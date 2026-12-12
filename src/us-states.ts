// The 50 states plus the District of Columbia, used by the legal tools'
// state pickers and checked on the server. Folded in from felonapp's /states.
export const US_STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut",
  "Delaware", "District of Columbia", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois",
  "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts",
  "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada",
  "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota",
  "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina",
  "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington",
  "West Virginia", "Wisconsin", "Wyoming",
] as const;

// A sentence estimate can also be asked about the federal system.
export const SENTENCE_JURISDICTIONS = [...US_STATES, "Federal"] as const;

export const SENTENCE_DISCLAIMER =
  "This is a rough, AI-generated estimate for general information only. It is not legal advice, " +
  "it may be wrong or out of date, and it is not checked against any state's current statutes or " +
  "sentencing guidelines. Actual sentences depend on the exact charges, plea agreements, the judge, " +
  "and facts this tool doesn't know. Talk to a defense attorney or public defender about your case.";
