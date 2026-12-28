use std::collections::{HashMap, HashSet};

use opencode_plugin_spec::{
    BookCommit, BookEntry, BookMapping, BookPick, BookPreview, BookReply, BookSource, BookStatus,
    Record, ServiceName,
};
use serde_json::Value;

use super::contract::{Action, Checked, Output, Permit, opaque};

const MAX_ROWS: usize = 500;

fn statement(source: BookSource) -> bool {
    use BookSource::{Brex, Manual, Mercury, Quickbooks, Ramp, Rho};
    matches!(source, Manual | Quickbooks | Brex | Rho | Ramp | Mercury)
}

fn mapping(m: &BookMapping, input: &Value) -> bool {
    let columns = match m.sign.as_str() {
        "negativeCharge" | "positiveCharge" => {
            m.amount.is_some() && m.debit.is_none() && m.credit.is_none()
        }
        "expenseLines" => m.amount.is_none() && m.debit.is_some() && m.credit.is_some(),
        _ => false,
    };
    let Some(fields) = input.as_object() else {
        return false;
    };
    let mut headers = HashSet::new();
    columns
        && matches!(m.calendar.as_str(), "iso" | "monthFirst" | "dayFirst")
        && matches!(m.radix.as_str(), "point" | "comma")
        && fields.iter().all(|(key, value)| {
            BookMapping::FIELDS.contains(&key.as_str())
                && value.as_str().is_some_and(|s| {
                    matches!(key.as_str(), "calendar" | "radix" | "sign")
                        || (!s.trim().is_empty()
                            && s.len() <= 256
                            && !s.chars().any(char::is_control)
                            && headers.insert(s))
                })
        })
}

pub fn valid_preview(r: &BookPreview, fields: &Value) -> bool {
    let p = r.period.as_bytes();
    p.len() == 7
        && p[..4].iter().all(u8::is_ascii_digit)
        && p[4] == b'-'
        && matches!(&p[5..], [b'0', b'1'..=b'9'] | [b'1', b'0'..=b'2'])
        && statement(r.source)
        && r.account.is_some() == r.company.is_some()
        && r.account.is_some() == r.role.is_some()
        && matches!(r.role.as_deref(), None | Some("bank" | "card" | "ledger"))
        && (r.cardholder.is_none() || r.role.as_deref() == Some("card"))
        && (r.file_grant.is_none() || r.grant.is_none())
        && match (r.source, &r.mapping) {
            (BookSource::Manual, Some(m)) => r.grant.is_none() && mapping(m, fields),
            (BookSource::Manual, None) => false,
            (_, m) => m.is_none(),
        }
}

pub fn valid_picks(input: &Value) -> bool {
    let Some(picks) = input.as_array() else {
        return false;
    };
    let mut seen = HashSet::new();
    (1..=MAX_ROWS).contains(&picks.len())
        && picks.iter().all(|pick| {
            pick.as_object().is_some_and(|o| o.len() == BookPick::FIELDS.len())
                && pick["rowRef"].as_str().is_some_and(|s| opaque(s) && seen.insert(s))
                && matches!(pick["decision"].as_str(), Some("add" | "keepSeparate" | "update"))
        })
}

#[derive(Default)]
pub struct Routes {
    direct: Vec<BookSource>,
    imports: Option<Imports>,
}

struct Imports {
    files: Vec<BookSource>,
    preview: Option<Preview>,
}

struct Preview {
    key: String,
    decisions: HashMap<String, &'static str>,
}

impl Routes {
    pub fn connect(&mut self, source: Option<BookSource>) -> Checked<()> {
        if !source.is_some_and(|s| self.direct.contains(&s)) {
            return Err(BookStatus::Unavailable);
        }
        self.direct.clear();
        Ok(())
    }

    pub fn preview(&mut self, r: &BookPreview) -> Checked<()> {
        let imports = self.imports.as_mut().ok_or(BookStatus::Unavailable)?;
        imports.preview = None;
        let offers = if r.grant.is_some() { &self.direct } else { &imports.files };
        offers.contains(&r.source).then_some(()).ok_or(BookStatus::Unavailable)
    }

    pub fn consume(&mut self, r: &BookCommit) -> Checked<()> {
        let imports = self.imports.as_mut().ok_or(BookStatus::Unavailable)?;
        let preview = imports.preview.as_ref().ok_or(BookStatus::Stale)?;
        if preview.key != r.selection {
            return Err(BookStatus::Stale);
        }
        if !r.picks.iter().all(|pick| {
            preview.decisions.get(&pick.row_ref).copied() == Some(pick.decision.as_str())
        }) {
            return Err(BookStatus::Denied);
        }
        imports.preview = None;
        Ok(())
    }

    fn offer(&mut self, reply: &mut BookReply) {
        let features = reply.features.get_or_insert_with(Vec::new);
        features.retain(|f| {
            ServiceName::LocalBooks.members().iter().any(|m| m.strip_suffix("Async") == Some(f.as_str()))
        });
        if features.iter().any(|f| f == "Grant") {
            self.direct = reply.direct.take().unwrap_or_default();
            self.direct.retain(|s| {
                matches!(s, BookSource::Gmail | BookSource::Drive)
                    || statement(*s) && *s != BookSource::Manual
            });
        }
        reply.direct = Some(self.direct.clone());
        if ["ImportPreview", "ImportCommit"].iter().all(|name| features.iter().any(|f| f == *name)) {
            let mut files = reply.imports.take().unwrap_or_default();
            files.retain(|s| statement(*s));
            self.imports = Some(Imports { files, preview: None });
        }
        reply.imports = Some(self.imports.as_ref().map(|i| i.files.clone()).unwrap_or_default());
    }

    pub fn publish(&mut self, action: &Action, reply: &mut BookReply) -> Checked<()> {
        if (reply.features.is_some() || reply.imports.is_some() || reply.direct.is_some())
            && !matches!(action, Action::Capabilities)
            || (reply.entries.is_some() || reply.blocked.is_some() || reply.sign.is_some())
                && !matches!(action, Action::ImportPreview(_))
            || (reply.updated.is_some() || reply.replayed.is_some())
                && !matches!(action, Action::ImportCommit(_))
        {
            return Err(BookStatus::Stale);
        }
        match action {
            Action::Capabilities => self.offer(reply),
            Action::ImportPreview(r) => {
                let imports = self.imports.as_mut().ok_or(BookStatus::Unavailable)?;
                imports.preview = Preview::issue(r, reply)?;
            }
            Action::ImportCommit(r) => {
                let updated = r.picks.iter().filter(|p| p.decision == "update").count();
                if reply.selection.is_none()
                    || reply.count != Some(r.picks.len() as i64)
                    || reply.updated != Some(updated as i64)
                    || ![reply.rejected, reply.replayed].into_iter().all(|v| {
                        v.is_some_and(|n| (0..=MAX_ROWS as i64).contains(&n))
                    })
                {
                    return Err(BookStatus::Incomplete);
                }
            }
            _ => {}
        }
        Ok(())
    }
}

impl Preview {
    fn issue(r: &BookPreview, reply: &BookReply) -> Checked<Option<Self>> {
        let key = reply.selection.as_ref().ok_or(BookStatus::Incomplete)?;
        let blocked = reply.blocked.ok_or(BookStatus::Incomplete)?;
        let sign = reply.sign.as_deref().ok_or(BookStatus::Incomplete)?;
        let rows = reply.entries.as_deref().ok_or(BookStatus::Incomplete)?;
        if rows.len() > MAX_ROWS || reply.count != Some(rows.len() as i64)
            || !matches!(sign, "negativeCharge" | "positiveCharge" | "expenseLines")
            || r.mapping.as_ref().is_some_and(|m| m.sign != sign)
        {
            return Err(BookStatus::Incomplete);
        }
        let mut decisions = HashMap::new();
        let mut seen = HashSet::new();
        let mut rejected = 0;
        for row in rows {
            if !row.row.is_some_and(|n| (1..=9_007_199_254_740_991).contains(&n) && seen.insert(n)) {
                return Err(BookStatus::Incomplete);
            }
            let decision = match row.state.as_deref() {
                Some("rejected") if rejection(row) => {
                    rejected += 1;
                    continue;
                }
                _ if !transaction(row, &r.period) => return Err(BookStatus::Incomplete),
                Some("new") => "add",
                Some("candidate") => "keepSeparate",
                Some("correction" | "settlement") => "update",
                Some("replay" | "superseded") if row.selection.is_none() => continue,
                _ => return Err(BookStatus::Incomplete),
            };
            let id = row.selection.as_ref().ok_or(BookStatus::Incomplete)?;
            if !opaque(id) || decisions.insert(id.clone(), decision).is_some() {
                return Err(BookStatus::Incomplete);
            }
        }
        if reply.rejected != Some(rejected) {
            return Err(BookStatus::Incomplete);
        }
        Ok((!blocked).then(|| Self { key: key.clone(), decisions }))
    }
}

fn rejection(row: &BookEntry) -> bool {
    row.selection.is_none() && row.date.is_none() && row.description.is_none()
        && row.amount_minor.is_none() && row.currency.is_none() && row.kind.is_none()
        && row.status.is_none() && row.reason.as_ref().is_some_and(|s| {
            (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        })
}

fn transaction(row: &BookEntry, period: &str) -> bool {
    row.reason.is_none()
        && row.date.as_deref().and_then(|d| d.strip_prefix(period)).is_some_and(|day| {
            matches!(day.as_bytes(), [b'-', b'0', b'1'..=b'9'] | [b'-', b'1'..=b'2', b'0'..=b'9'] | [b'-', b'3', b'0'..=b'1'])
        })
        && row.description.as_ref().is_some_and(|s| {
            !s.is_empty() && s.encode_utf16().count() <= 200 && !s.chars().any(char::is_control)
        })
        && row.currency.as_ref().is_some_and(|s| s.len() == 3 && s.bytes().all(|b| b.is_ascii_uppercase()))
        && row.amount_minor.is_some_and(|n| (1..=9_007_199_254_740_991).contains(&n.unsigned_abs()))
        && matches!(row.kind.as_deref(), Some("charge" | "expense" | "payment" | "refund" | "transfer" | "unknown"))
        && matches!(row.status.as_deref(), Some("posted" | "pending" | "unknown"))
}

pub fn dispatch(_: &Permit) -> Checked<Output> {
    Err(BookStatus::Unavailable)
}
