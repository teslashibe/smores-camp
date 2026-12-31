import type { Lead } from "../adapter"

const lookups = `companies_count companies_department_size companies_domain_lookup companies_scouting_report
companies_search companies_talent_flow companies_talent_rivals contacts_find_work_email contacts_validate_email
jobs_count jobs_search linkedin_batch_live_fetch linkedin_company_live_fetch linkedin_company_posts
linkedin_company_posts_aa8e30936c1f linkedin_post linkedin_post_comments linkedin_post_reactions
linkedin_post_search linkedin_profile_comments linkedin_profile_live_fetch linkedin_profile_posts
linkedin_profile_reactions linkedin_search_posts linkedin_standardize_company linkedin_standardize_profile
people_count people_kitchen_sink people_resolve people_search people_stealth_founders people_stealth_founders_count
reference_company_typeahead reference_industries reference_job_title_variations reference_location_typeahead
reference_regions reference_technologies search_companies_and_people search_companies_and_people_count
search_natural_language search_parse_natural_language`
const research = new Set(lookups.split(/\s+/).map(key => "smore_lookup_" + key))
export const chatTools = new Set([...research,
  "smore_list_linkedin_account_campaigns", "smore_list_linkedin_campaign_recipients", "smore_list_workspace_campaigns",
  "smore_list_linkedin_connections", "smore_get_linkedin_activity_policy", "smore_list_linkedin_people",
  "smore_list_linkedin_conversations", "smore_get_linkedin_conversation", "smore_draft_linkedin_message",
  "smore_list_linkedin_templates", "smore_preview_linkedin_template", "smore_save_linkedin_template",
  "smore_get_linkedin_automation_defaults", "smore_set_linkedin_automation_defaults",
])

function strings(data: unknown, fields: string[], children: unknown[], companies: Set<string>, key = "") {
  if (typeof data === "string") {
    fields.push(data)
    if (/^(?:company|employer|organization|organisation)(?:_?name)?$/i.test(key)) companies.add(value(data))
  }
  else if (Array.isArray(data)) {
    for (const item of data) {
      if (typeof item === "string") strings(item, fields, children, companies, key)
      else if (item && typeof item === "object") children.push(item)
    }
  } else if (data && typeof data === "object") {
    for (const [name, field] of Object.entries(data)) {
      strings(field, fields, children, companies, name === "name" && key ? key + "_name" : name)
    }
  }
}

const normal = (url: string) => url.split(/[?#]/)[0].replace(/^https:\/\/www\./i, "https://").replace(/\/+$/, "").toLowerCase()
const profile = (url: string) => /^https:\/\/(?:www\.)?linkedin\.com\/in\//i.test(url)
const value = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase()
const event = /^(?:jobs_search|companies_(department_size|talent_flow|talent_rivals)|people_stealth_founders|linkedin_(?:search_posts|post(?:_.*)?|company_posts(?:_.*)?|profile_(?:comments|posts|reactions)))$/
const personLookup = /^(?:people_(?:search|resolve|kitchen_sink|stealth_founders)|linkedin_(?:profile_live_fetch|batch_live_fetch|standardize_profile)|search_(?:natural_language|companies_and_people))$/

function contact(source: unknown, companies: Set<string>) {
  if (!source || typeof source !== "object" || Array.isArray(source) || companies.size !== 1) return
  const record = source as Record<string, unknown>
  const employer = record.company ?? record.company_name ?? record.companyName ?? record.employer ?? record.organization ?? record.organisation
  const company = employer && typeof employer === "object" && "name" in employer ? employer.name : employer
  if (typeof company !== "string" || !company.trim() || !companies.has(value(company)) ||
      !Object.values(record).some(v => typeof v === "string" && profile(v)) ||
      /[\p{Cc}\p{Cs}]/u.test(company) || Array.from(company).length > 300) return
  const names = [record.first_name, record.firstName].filter((first): first is string => typeof first === "string" &&
    !!first.trim() && !/[\p{Cc}\p{Cs}]/u.test(first) && Array.from(first).length <= 200)
  return { names: names.map(first => first.trim()), company: company.trim() }
}

export function Evidence() {
  type Citation = { time: string; kind: string; fields: string[]; profiles: string[]; companies: Set<string> }
  const links = new Map<string, Citation[]>()
  const people = new Map<string, Set<string>>()
  const contacts = new Map<string, Set<string>>()
  function observe(tool: string, data: unknown, observed_at = new Date().toISOString()) {
    if (!research.has(tool)) throw new Error("Unrecognized lookup")
    const name = tool.slice("smore_lookup_".length)
    const signal_type = event.test(name) ? name : "icp_match"
    const records = [data]
    while (records.length) {
      const source = records.pop()
      const fields: string[] = []
      const companies = new Set<string>()
      strings(source, fields, records, companies)
      const profiles = [...new Set(fields.filter(profile).map(normal))]
      if (profiles.length > 1) continue
      const person = profiles.length === 1 && personLookup.test(name) && contact(source, companies)
      if (person) {
        const employers = people.get(profiles[0]) ?? new Set<string>()
        employers.add(value(person.company))
        people.set(profiles[0], employers)
        const key = JSON.stringify([profiles[0], person.company])
        const names = contacts.get(key) ?? new Set<string>()
        for (const first of person.names) names.add(first)
        contacts.set(key, names)
      }
      const facts = fields.filter(field => !/^https?:\/\//i.test(field))
      const citation = { time: observed_at, kind: signal_type, fields: facts, profiles, companies }
      for (const url of new Set(fields.filter(field => /^https:\/\//i.test(field)))) {
        const bucket = links.get(url) ?? []
        bucket.push(citation)
        links.set(url, bucket)
      }
    }
    return { data, signal_type, observed_at }
  }
  function supports(lead: Lead) {
    const id = normal(lead.profile_url)
    const company = value(lead.company)
    const quote = lead.signal_summary
    const employers = people.get(id)
    if (!quote.trim()) return false
    return links.get(lead.source_url)?.some(c => c.kind === lead.signal_type && c.time === lead.observed_at &&
      c.fields.some(f => f.includes(quote)) && (c.profiles.includes(id) ||
        (!c.profiles.length && company && c.companies.size === 1 && c.companies.has(company) &&
          employers?.size === 1 && employers.has(company)))) === true
  }
  function firstName(lead: Lead) {
    const id = normal(lead.profile_url)
    if (people.get(id)?.size !== 1) return
    const names = contacts.get(JSON.stringify([id, lead.company]))
    return names?.size === 1 ? names.values().next().value : undefined
  }
  return { observe, supports, firstName, lookup: (name: string) => research.has(name) }
}
