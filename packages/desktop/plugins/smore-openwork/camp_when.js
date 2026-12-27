// When a team member's job runs: the schedules the add-a-member flow offers, reading a schedule
// from someone's own words, the label of a schedule and the next time it runs.
//
// A schedule is an id: one of SCHEDULES, or "cron:" and five cron fields for one the words gave
// that SCHEDULES has no id for ("cron:0 19 * * *"). The server's automations run the cron as written.
// camp_team.js re-exports everything here, so `require("./camp_team").scheduleLabel` keeps working.

// Every schedule the set-up offers is a plain cron, which the server's automations run as written.
const SCHEDULES = Object.freeze({
    "d-0600": { label: "Every day at 6:00 am", cron: "0 6 * * *" },
    "wd-0600": { label: "Weekdays at 6:00 am", cron: "0 6 * * 1-5" },
    "d-0730": { label: "Every day at 7:30 am", cron: "30 7 * * *" },
    "wd-0730": { label: "Weekdays at 7:30 am", cron: "30 7 * * 1-5" },
    "d-0800": { label: "Every day at 8:00 am", cron: "0 8 * * *" },
    "wd-0800": { label: "Weekdays at 8:00 am", cron: "0 8 * * 1-5" },
    "d-0900": { label: "Every day at 9:00 am", cron: "0 9 * * *" },
    "wd-0900": { label: "Weekdays at 9:00 am", cron: "0 9 * * 1-5" },
    "wd-1000": { label: "Weekdays at 10:00 am", cron: "0 10 * * 1-5" },
    "d-1800": { label: "Every day at 6:00 pm", cron: "0 18 * * *" },
    "d-2000": { label: "Every day at 8:00 pm", cron: "0 20 * * *" },
    "twice": { label: "Every day at 9:00 am and 3:00 pm", cron: "0 9,15 * * *" },
    "hourly": { label: "Every hour", cron: "0 * * * *" },
    "mon-0600": { label: "Mondays at 6:00 am", cron: "0 6 * * 1" },
    "mon-0800": { label: "Mondays at 8:00 am", cron: "0 8 * * 1" },
    "mon-0900": { label: "Mondays at 9:00 am", cron: "0 9 * * 1" },
    "fri-0900": { label: "Fridays at 9:00 am", cron: "0 9 * * 5" },
    "fri-1600": { label: "Fridays at 4:00 pm", cron: "0 16 * * 5" },
    "sun-1800": { label: "Sundays at 6:00 pm", cron: "0 18 * * 0" },
    "first-0900": { label: "The 1st of each month at 9:00 am", cron: "0 9 1 * *" },
});

const ANY_SCHEDULE = Object.freeze(["d-0900", "wd-0900", "d-1800", "twice", "hourly", "mon-0900", "fri-1600", "first-0900"]);

const CRON_PREFIX = "cron:";
const DAY_WORDS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_PLURALS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const DAY = "(?:sun|mon|tues|wednes|thurs|fri|satur)day";
// A part of the day said without a time, and the time it stands for: "every Friday afternoon" is
// Fridays at 4:00 pm, as the add-a-member board reads it back.
const DAY_PARTS = [
    [/\b(mornings?)\b/, 9],
    [/\b(afternoons?)\b/, 16],
    [/\b(evenings?)\b/, 18],
    [/\b(nights?|tonight)\b/, 20],
    [/\b(noon|midday|lunchtime)\b/, 12],
    [/\bmidnight\b/, 0],
];
// Words that say the time named is after noon ("every evening at 7" is 7:00 pm).
const AFTER_NOON = /\b(afternoons?|evenings?|nights?|tonight|pm|p\.m\.)\b/;

// Words that make a job happen again and again, which a cron can hold.
const REPEATS = new RegExp(`\\b(every|each|daily|weekly|monthly|hourly|nightly|weekdays|weekends|${DAY}s|once an?|twice an?)\\b`);
// A job that happens once ("tomorrow at 9", "next Friday", "in 2 hours", "on March 3"). The
// server's automations run on a repeating schedule here, so such words give no schedule and the
// person picks one.
const ONCE = new RegExp(`\\b(tomorrow|today|tonight|(this|next) ${DAY}|in (an?|one|\\d+) (minutes?|hours?|days?|weeks?)|(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]* \\d{1,2}(st|nd|rd|th)?\\b|\\d{1,2}/\\d{1,2})`);
// A rhythm a cron can't hold exactly: every other week, every second Tuesday, every 3 days, the
// last day of the month, once a year. These give no schedule either.
const UNEVEN = new RegExp(`\\b(fortnight(ly)?|bi-?weekly|bi-?monthly|every (other|second|third|fourth|2nd|3rd|4th) (day|week|month|year|weekend|morning|afternoon|evening|night|${DAY})s?|every \\d+ (days|weeks|months|years)|(last|final) (day|weekday|${DAY}) of|every year|yearly|annually|once a year)\\b`);

// What a schedule id stands for, { label, cron }: one of SCHEDULES, or a "cron:" schedule of the
// kinds parseWhen makes. Null for anything else.
function scheduleOf(id) {
    if (typeof id !== "string" || !id) return null;
    if (Object.prototype.hasOwnProperty.call(SCHEDULES, id)) return SCHEDULES[id];
    if (!id.startsWith(CRON_PREFIX)) return null;
    const cron = id.slice(CRON_PREFIX.length);
    const label = cronLabel(cron);
    return label ? { label, cron } : null;
}

function scheduleLabel(id) {
    const schedule = scheduleOf(id);
    return schedule ? schedule.label : "";
}

// The times a job's menu offers: its own choices, else every common one, and the one it has.
function scheduleOptions(theJob) {
    const ids = (theJob.choices && theJob.choices.length ? theJob.choices : ANY_SCHEDULE).filter((id) => scheduleOf(id));
    if (scheduleOf(theJob.schedule) && ids.indexOf(theJob.schedule) < 0) ids.push(theJob.schedule);
    return ids.map((id) => ({ value: id, label: scheduleOf(id).label }));
}

function clock(hour, minute) {
    return `${hour % 12 || 12}:${minute < 10 ? "0" : ""}${minute} ${hour < 12 ? "am" : "pm"}`;
}

function ordinal(n) {
    const tens = n % 100;
    const end = tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
    return `${n}${end}`;
}

// The label of a cron parseWhen makes: every few minutes or hours, a time every day, on weekdays,
// at weekends, on named days, or on one day of each month. "" for any other cron.
function cronLabel(cron) {
    const f = String(cron).split(" ");
    if (f.length !== 5 || f[3] !== "*") return "";
    const rest = f.slice(2).join(" ");
    if (f.join(" ") === "* * * * *") return "Every minute";
    const minutes = /^\*\/(\d{1,2})$/.exec(f[0]);
    if (minutes && f[1] === "*" && rest === "* * *" && Number(minutes[1]) >= 2 && Number(minutes[1]) <= 59) return `Every ${Number(minutes[1])} minutes`;
    if (f.join(" ") === "0 * * * *") return "Every hour";
    const daytime = /^(\d{1,2})-(\d{1,2})$/.exec(f[1]);
    if (f[0] === "0" && rest === "* * *" && daytime && Number(daytime[1]) <= Number(daytime[2]) && Number(daytime[2]) <= 23) return `Hourly from ${clock(Number(daytime[1]), 0)} to ${clock(Number(daytime[2]), 0)}`;
    const hours = /^\*\/(\d{1,2})$/.exec(f[1]);
    if (hours && f[0] === "0" && rest === "* * *" && Number(hours[1]) >= 2 && Number(hours[1]) <= 23) return `Every ${Number(hours[1])} hours`;
    if (!/^\d{1,2}$/.test(f[0]) || !/^\d{1,2}$/.test(f[1]) || Number(f[0]) > 59 || Number(f[1]) > 23) return "";
    const at = clock(Number(f[1]), Number(f[0]));
    if (/^\d{1,2}$/.test(f[2]) && Number(f[2]) >= 1 && Number(f[2]) <= 31 && f[4] === "*") return `The ${ordinal(Number(f[2]))} of each month at ${at}`;
    if (f[2] !== "*") return "";
    if (f[4] === "*") return `Every day at ${at}`;
    if (f[4] === "1-5") return `Weekdays at ${at}`;
    if (f[4] === "0,6") return `Weekends at ${at}`;
    if (!/^[0-6](,[0-6])*$/.test(f[4])) return "";
    const days = f[4].split(",").map((d) => DAY_PLURALS[Number(d)]);
    return `${days.length > 1 ? `${days.slice(0, -1).join(", ")} and ${days[days.length - 1]}` : days[0]} at ${at}`;
}

// The schedule someone's words say, as a schedule id, or "" when they say none a cron can hold.
// It reads every few minutes or hours, the days (every day, weekdays, weekends, named days,
// weekly, monthly, the 15th) and the time (4pm, 16:00, "at 4", morning, afternoon, evening, night).
// A time alone is every day, days alone are at 9:00 am, and "weekly" with no day is Mondays.
// Words for one time only ("tomorrow at 9") or for a rhythm a cron can't hold ("every other
// week") give "", so the person picks a time.
function parseWhen(text) {
    const said = plain(text);
    if ((ONCE.test(said) && !REPEATS.test(said)) || UNEVEN.test(said)) return "";
    const every = said.match(/\bevery (\d{1,2}) (hours?|hrs?|minutes?|mins?)\b/);
    if (every) {
        const n = Number(every[1]);
        if (every[2].startsWith("h")) return n >= 1 && n <= 23 ? scheduleId(n === 1 ? "0 * * * *" : `0 */${n} * * *`) : "";
        return n >= 1 && n <= 59 ? scheduleId(n === 1 ? "* * * * *" : `*/${n} * * * *`) : "";
    }
    if (/\b(every hour|each hour|hourly|once an hour)\b/.test(said)) return scheduleId("0 * * * *");
    if (/\b(every minute|each minute)\b/.test(said)) return scheduleId("* * * * *");
    if (/\btwice a day\b/.test(said)) return "twice";
    const days = daysIn(said);
    const date = monthDay(said, days);
    const time = timeIn(said);
    if (!days && !date && !time) return "";
    const [hour, minute] = time || [9, 0];
    if (date || days === "month") return scheduleId(`${minute} ${hour} ${date || 1} * *`);
    return scheduleId(`${minute} ${hour} * * ${!days || days === "day" ? "*" : days}`);
}

// The words as parseWhen reads them: lower case, one space between words and one at each end.
function plain(text) {
    return ` ${String(text || "").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim()} `;
}

// SCHEDULES' own id for a cron when it has one, else a "cron:" id.
function scheduleId(cron) {
    return Object.keys(SCHEDULES).find((id) => SCHEDULES[id].cron === cron) || `${CRON_PREFIX}${cron}`;
}

// The day of the month the words name, or 0: "the 15th of each month" always, "on the 3rd" when
// they name no other day, and "the 20th" beside monthly. A number alone ("the 2nd floor") is no day.
function monthDay(said, days) {
    const named = said.match(/\b(\d{1,2})(?:st|nd|rd|th) of (?:the|each|every) month\b/)
        || (!days && said.match(/\bon the (\d{1,2})(?:st|nd|rd|th)\b/))
        || (days === "month" && said.match(/\bthe (\d{1,2})(?:st|nd|rd|th)\b/));
    const day = named ? Number(named[1]) : 0;
    return day >= 1 && day <= 31 ? day : 0;
}

function daysIn(said) {
    if (/\b(monthly|every month|each month|once a month|(first|1st) of (the|each|every) month)\b/.test(said)) return "month";
    if (/\b(weekdays|every weekday|each weekday|workdays|every workday|working days|monday to friday|mondays? through fridays?)\b/.test(said)) return "1-5";
    if (/\b(weekends|every weekend|each weekend|on the weekend|at the weekend)\b/.test(said)) return "0,6";
    const named = DAY_WORDS.map((day, i) => (new RegExp(`\\b${day}s?\\b`).test(said) ? i : -1)).filter((i) => i >= 0);
    if (named.length) return named.join(",");
    if (/\b(every day|each day|daily|every morning|each morning|every afternoon|every evening|each evening|every night|nightly)\b/.test(said)) return "day";
    if (/\b(weekly|every week|each week|once a week)\b/.test(said)) return "1";
    return "";
}

// [hour, minute] from the words, or null.
function timeIn(said) {
    const twelve = said.match(/\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)/);
    if (twelve && Number(twelve[1]) >= 1 && Number(twelve[1]) <= 12) {
        return [(Number(twelve[1]) % 12) + (twelve[3][0] === "p" ? 12 : 0), twelve[2] ? Number(twelve[2]) : 0];
    }
    const late = AFTER_NOON.test(said);
    const clockTime = said.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (clockTime) return [afterNoon(Number(clockTime[1]), late, said), Number(clockTime[2])];
    // "at 4" is in the afternoon and "at 8" in the morning, as people say them, unless the words
    // say which part of the day: "every evening at 7" is 7:00 pm and "every morning at 5" 5:00 am.
    const at = said.match(/\bat (\d{1,2})\b/);
    if (at && Number(at[1]) >= 1 && Number(at[1]) <= 12) {
        const hour = Number(at[1]);
        if (late) return [afterNoon(hour, true, said), 0];
        if (/\bmornings?\b/.test(said)) return [hour % 12, 0];
        return [hour === 12 || hour > 6 ? hour : hour + 12, 0];
    }
    const part = DAY_PARTS.find((p) => p[0].test(said));
    return part ? [part[1], 0] : null;
}

// An hour from 1 to 11 said with evening, night or afternoon is after noon; 12 at night is midnight.
function afterNoon(hour, late, said) {
    if (!late || hour > 12) return hour;
    if (hour === 12) return /\b(nights?|tonight)\b/.test(said) ? 0 : 12;
    return hour + 12;
}

// What the words say about when, taken out, as a job reads once its time was changed to another:
// "Every Friday afternoon, read what we shipped" reads "Read what we shipped". Words that only
// describe ("a weekly update") stay.
const PART = "(?: (?:morning|afternoon|evening|night)s?)?";
const MORE_DAYS = `(?: and (?:${DAY})s?)*`;
const WHEN_PHRASES = [
    /\b(?:on )?the \d{1,2}(?:st|nd|rd|th) of (?:the|each|every) month\b/gi,
    /\b(?:on |of )?(?:the )?(?:first|1st) of (?:the|each|every) month\b/gi,
    new RegExp(`\\b(?:every|each|on) (?:day|weekday|workday|week|month|morning|afternoon|evening|night|hour|weekend|${DAY})s?(?! of\\b)${PART}${MORE_DAYS}`, "gi"),
    /\bevery \d{1,2} (?:hours?|hrs?|minutes?|mins?)\b/gi,
    new RegExp(`(^|[,;:]) ?(?:${DAY})s?${PART}${MORE_DAYS}\\b`, "gi"),
    new RegExp(`\\b(?:${DAY})s? (?:morning|afternoon|evening|night)s?\\b`, "gi"),
    /\b(?:at |by )?\d{1,2}(?::\d{2})? ?(?:am|pm|a\.m\.|p\.m\.)/gi,
    /\bat \d{1,2}(?::\d{2})?\b/gi,
    /\b\d{1,2}:\d{2}\b/gi,
    /\b(?:on |every |each )?(?:weekdays|weekends|workdays)\b/gi,
    /\b(?:every|each) (?:month|week|day)\b(?! of\b)/gi,
    /\b(?:twice|once) (?:a|an|per|each) (?:day|week|month|hour)\b/gi,
    /\bin the (?:morning|afternoon|evening)\b/gi,
    /\bat (?:night|noon|midnight|lunchtime)\b/gi,
    /(^|[,;:]) ?(?:daily|weekly|monthly|hourly|nightly)(?= ?(?:[,;:]|$))/gi,
    / (?:daily|weekly|monthly|hourly|nightly)(?= ?[.!?]?$)/gi,
];

function withoutWhen(text) {
    const said = plain(text);
    let words = String(text || "").replace(/\s+/g, " ").trim();
    for (const phrase of WHEN_PHRASES) words = words.replace(phrase, (all, lead) => (typeof lead === "string" ? lead : " "));
    // "on the 3rd" goes only where it named the day of the month.
    if (monthDay(said, daysIn(said))) words = words.replace(/\b(?:on )?the \d{1,2}(?:st|nd|rd|th)\b/gi, " ");
    words = words
        .replace(/\s+([,.;:!?])/g, "$1")
        .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^[,;:.\s]+|[,;:\s]+$/g, "")
        .replace(/^(?:and|then)\s+/i, "");
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

// A job's words as its run gets them: as said, unless they name a time other than the job's own,
// which they no longer say.
function wordsFor(text, schedule) {
    const said = parseWhen(text);
    if (!said || said === schedule) return text;
    return withoutWhen(text) || text;
}

// One cron field as the values it allows, or null for "*": numbers, ranges, lists and steps.
function cronField(field, min, max) {
    if (field === "*") return null;
    const out = [];
    for (const part of field.split(",")) {
        const [span, by] = part.split("/");
        const step = by ? Math.max(1, parseInt(by, 10) || 1) : 1;
        const range = span === "*" ? [min, max] : span.split("-").map((n) => parseInt(n, 10));
        const stop = range.length > 1 ? range[1] : by ? max : range[0];
        for (let n = range[0]; n <= stop; n += step) if (n >= min && n <= max) out.push(n);
    }
    return out;
}

// The next local time a five-field cron of the kinds above matches, or null.
function nextRun(cron, now) {
    if (!cron) return null;
    const f = cron.split(" ");
    if (f.length !== 5) return null;
    const mins = cronField(f[0], 0, 59);
    const hours = cronField(f[1], 0, 23);
    const days = cronField(f[2], 1, 31);
    const weekdays = cronField(f[4], 0, 6);
    const at = new Date(now);
    at.setSeconds(0, 0);
    at.setMinutes(at.getMinutes() + 1);
    for (let i = 0; i < 60 * 24 * 62; i += 1) {
        if (
            (!mins || mins.indexOf(at.getMinutes()) >= 0)
            && (!hours || hours.indexOf(at.getHours()) >= 0)
            && (!days || days.indexOf(at.getDate()) >= 0)
            && (!weekdays || weekdays.indexOf(at.getDay()) >= 0)
        ) {
            return at.getTime();
        }
        at.setMinutes(at.getMinutes() + 1);
    }
    return null;
}

// Most recent scheduled local minute, coalescing missed slots after sleep.
// Keys omit offsets: a repeated DST hour or a clock rollback cannot run twice.
function latestRun(cron, now) {
    if (!cron || (!cronLabel(cron) && !Object.values(SCHEDULES).some((schedule) => schedule.cron === cron))) return null;
    const f = cron.split(" ");
    const mins = cronField(f[0], 0, 59) || Array.from({ length: 60 }, (_, i) => i);
    const hours = cronField(f[1], 0, 23) || Array.from({ length: 24 }, (_, i) => i);
    const days = cronField(f[2], 1, 31);
    const weekdays = cronField(f[4], 0, 6);
    const today = new Date(now);
    for (let offset = 0; offset < 62; offset += 1) {
        const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset, 12);
        if (days && days.indexOf(day.getDate()) < 0) continue;
        if (weekdays && weekdays.indexOf(day.getDay()) < 0) continue;
        let latest = null;
        for (const hour of hours) for (const minute of mins) {
            const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
            if (at.getHours() !== hour || at.getMinutes() !== minute || at.getTime() > now) continue;
            if (!latest || at.getTime() > latest.at) {
                const pad = (n) => String(n).padStart(2, "0");
                latest = { at: at.getTime(), key: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(hour)}:${pad(minute)}` };
            }
        }
        if (latest) return latest;
    }
    return null;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function whenLabel(at, now) {
    const d = new Date(at);
    const today = new Date(now);
    const hour = d.getHours() % 12 || 12;
    const mins = d.getMinutes() < 10 ? `0${d.getMinutes()}` : `${d.getMinutes()}`;
    const time = `${hour}:${mins} ${d.getHours() < 12 ? "am" : "pm"}`;
    const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const gap = Math.round((dayStart(d) - dayStart(today)) / 86400000);
    if (gap === 0) return `Today at ${time}`;
    if (gap === 1) return `Tomorrow at ${time}`;
    if (gap < 7) return `${DAY_NAMES[d.getDay()]} at ${time}`;
    return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()} at ${time}`;
}

module.exports = {
    SCHEDULES,
    ANY_SCHEDULE,
    scheduleOf,
    scheduleLabel,
    scheduleOptions,
    parseWhen,
    withoutWhen,
    wordsFor,
    nextRun,
    latestRun,
    whenLabel,
};
