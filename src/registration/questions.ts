// Everything the registration form asks, in order. Edit the wording, options or
// order here; the rest of the bot adapts automatically.

export type AnswerValue = string | number | string[];
export type Answers = Record<string, AnswerValue>;

interface QuestionBase {
  /** Key the answer is stored under. Don't rename once people have registered. */
  id: string;
  /** Short name used in summaries and the CSV export. Must be unique. */
  label: string;
  /** Heading the answer is grouped under in summaries. */
  section: string;
  prompt: string;
  optional?: boolean;
  /** Ask only when this returns true (used for follow-up questions). */
  when?: (answers: Answers) => boolean;
  /** When this returns a value, it is stored and the question is not asked. */
  autoAnswer?: (answers: Answers) => AnswerValue | undefined;
}

export interface TextQuestion extends QuestionBase {
  kind: "text";
  maxLength: number;
  /** Returns an error message for an unacceptable answer, or null if it's fine. */
  validate?: (text: string) => string | null;
}

export interface NumberQuestion extends QuestionBase {
  kind: "number";
  min: number;
  max: number;
  rangeError: string;
  /** Answers below `value` end the registration with `message`. */
  stopBelow?: { value: number; message: string };
}

export interface ChoiceQuestion extends QuestionBase {
  kind: "choice";
  options: readonly string[];
  columns: 1 | 2;
}

export interface MultiChoiceQuestion extends QuestionBase {
  kind: "multi";
  options: readonly { key: string; label: string }[];
}

export interface PhoneQuestion extends QuestionBase {
  kind: "phone";
}

export type Question = TextQuestion | NumberQuestion | ChoiceQuestion | MultiChoiceQuestion | PhoneQuestion;

// ---------- Option lists ----------

export const NCR = "NCR (Metro Manila)";

export const REGIONS = [
  NCR,
  "CAR (Cordillera)",
  "I – Ilocos",
  "II – Cagayan Valley",
  "III – Central Luzon",
  "IV-A – CALABARZON",
  "MIMAROPA",
  "V – Bicol",
  "VI – Western Visayas",
  "NIR – Negros Island",
  "VII – Central Visayas",
  "VIII – Eastern Visayas",
  "IX – Zamboanga Peninsula",
  "X – Northern Mindanao",
  "XI – Davao",
  "XII – SOCCSKSARGEN",
  "XIII – Caraga",
  "BARMM",
] as const;

export const EDUCATION_LEVELS = [
  "Elementary",
  "High school",
  "Senior high school",
  "Vocational / TESDA",
  "College undergraduate",
  "College graduate",
  "Post-graduate",
  "No formal schooling",
] as const;

export const EMPLOYMENT_STATUSES = [
  "Employed – full-time",
  "Employed – part-time",
  "Self-employed",
  "Freelancer / gig worker",
  "Unemployed",
  "Student",
  "Retired",
  "Other",
] as const;

export const NEEDS = [
  { key: "employment", label: "Employment" },
  { key: "freelance", label: "Freelance / temporary work" },
  { key: "financial", label: "Financial assistance" },
  { key: "business", label: "Business / livelihood support" },
  { key: "education", label: "Education / training" },
  { key: "other", label: "Other assistance" },
] as const;

export type NeedKey = (typeof NEEDS)[number]["key"];

const INCOME_RANGES = [
  "No income",
  "Below ₱10,000",
  "₱10,000 – ₱20,000",
  "₱20,001 – ₱40,000",
  "Above ₱40,000",
] as const;

// ---------- Helpers ----------

export function selectedNeeds(answers: Answers): string[] {
  return Array.isArray(answers.needs) ? answers.needs : [];
}

/** For follow-up questions: ask when the person picked any of these needs. */
function ifNeeds(...keys: NeedKey[]): (answers: Answers) => boolean {
  return (answers) => selectedNeeds(answers).some((k) => (keys as string[]).includes(k));
}

function atLeast(min: number, message: string): (text: string) => string | null {
  return (text) => (text.length < min ? message : null);
}

// ---------- The form ----------

const PERSONAL = "👤 Personal";
const LOCATION = "📍 Location";
const BACKGROUND = "🎓 Background";
const NEEDS_SECTION = "🤝 Support needs";
const DETAILS = "📝 More details";

export const QUESTIONS: readonly Question[] = [
  // Step 2: personal details
  {
    kind: "text",
    id: "fullName",
    label: "Full name",
    section: PERSONAL,
    prompt: "👤 What is your full name?\n(First name, middle name, last name)",
    maxLength: 100,
    validate: (text) => (text.length < 2 || !/\p{L}/u.test(text) ? "Please type your full name." : null),
  },
  {
    kind: "number",
    id: "age",
    label: "Age",
    section: PERSONAL,
    prompt: "🎂 How old are you?\n(Type a number, for example 25)",
    min: 1,
    max: 120,
    rangeError: "Please type your age as a number, for example 25.",
    stopBelow: {
      value: 18,
      message: "Sorry, registration is only open to adults (18 years and older). Thank you for your interest! 🙏",
    },
  },
  {
    kind: "phone",
    id: "mobile",
    label: "Mobile number",
    section: PERSONAL,
    prompt: "📱 What is your mobile number?\n\nTap “Share my number” below, or type it (for example 09171234567).",
    optional: true,
  },
  {
    kind: "choice",
    id: "region",
    label: "Region",
    section: LOCATION,
    prompt: "📍 Which region do you live in?",
    options: REGIONS,
    columns: 2,
  },
  {
    kind: "text",
    id: "province",
    label: "Province",
    section: LOCATION,
    prompt: "🏞 Which province?",
    maxLength: 100,
    validate: atLeast(2, "Please type the name of your province."),
    autoAnswer: (answers) => (answers.region === NCR ? "Metro Manila" : undefined),
  },
  {
    kind: "text",
    id: "city",
    label: "City / municipality",
    section: LOCATION,
    prompt: "🏙 Which city or municipality?",
    maxLength: 100,
    validate: atLeast(2, "Please type the name of your city or municipality."),
  },
  {
    kind: "text",
    id: "barangay",
    label: "Barangay",
    section: LOCATION,
    prompt: "🏘 Which barangay?",
    optional: true,
    maxLength: 100,
  },
  {
    kind: "choice",
    id: "education",
    label: "Education",
    section: BACKGROUND,
    prompt: "🎓 What is your highest educational attainment?",
    optional: true,
    options: EDUCATION_LEVELS,
    columns: 2,
  },
  {
    kind: "choice",
    id: "employmentStatus",
    label: "Employment status",
    section: BACKGROUND,
    prompt: "💼 What is your current employment status?",
    options: EMPLOYMENT_STATUSES,
    columns: 2,
  },
  {
    kind: "text",
    id: "skills",
    label: "Skills",
    section: BACKGROUND,
    prompt: "🛠 What are your skills?\n(For example: cooking, driving, computer skills, carpentry)",
    optional: true,
    maxLength: 300,
  },
  {
    kind: "text",
    id: "experience",
    label: "Experience",
    section: BACKGROUND,
    prompt: "📋 Briefly describe your work experience.\n(For example: 2 years as a cashier at a grocery store)",
    optional: true,
    maxLength: 800,
  },

  // Step 3: support needs
  {
    kind: "multi",
    id: "needs",
    label: "Support needs",
    section: NEEDS_SECTION,
    prompt: "🤝 What kind of support do you need?\n\nTap all that apply, then tap Done.",
    options: NEEDS,
  },

  // Step 4: follow-up questions, asked only for the needs that were picked
  {
    kind: "text",
    id: "jobType",
    label: "Job wanted",
    section: DETAILS,
    prompt: "💼 What kind of job are you looking for?\n(For example: sales staff, driver, call center agent)",
    maxLength: 200,
    when: ifNeeds("employment"),
  },
  {
    kind: "choice",
    id: "workSetup",
    label: "Work setup",
    section: DETAILS,
    prompt: "🏢 Where would you prefer to work?",
    optional: true,
    options: ["On-site", "Work from home", "Hybrid", "No preference"],
    columns: 2,
    when: ifNeeds("employment", "freelance"),
  },
  {
    kind: "choice",
    id: "desiredSalary",
    label: "Desired monthly salary",
    section: DETAILS,
    prompt: "💵 What monthly salary are you hoping for?",
    optional: true,
    options: ["Below ₱10,000", "₱10,000 – ₱20,000", "₱20,001 – ₱30,000", "₱30,001 – ₱50,000", "Above ₱50,000"],
    columns: 1,
    when: ifNeeds("employment"),
  },
  {
    kind: "text",
    id: "freelanceWork",
    label: "Freelance work offered",
    section: DETAILS,
    prompt:
      "🧰 What freelance or short-term work can you do?\n(For example: virtual assistant, graphic design, construction work)",
    maxLength: 200,
    when: ifNeeds("freelance"),
  },
  {
    kind: "choice",
    id: "availability",
    label: "Availability",
    section: DETAILS,
    prompt: "🕒 How much time can you give to work?",
    optional: true,
    options: ["Full-time", "Part-time", "Weekends only", "Flexible / on-call"],
    columns: 2,
    when: ifNeeds("freelance"),
  },
  {
    kind: "choice",
    id: "householdIncome",
    label: "Household monthly income",
    section: DETAILS,
    prompt: "🏠 What is your household's total monthly income?",
    optional: true,
    options: INCOME_RANGES,
    columns: 1,
    when: ifNeeds("financial", "business"),
  },
  {
    kind: "number",
    id: "dependents",
    label: "Dependents",
    section: DETAILS,
    prompt: "👨‍👩‍👧 How many people depend on you financially?\n(Type a number, for example 3)",
    optional: true,
    min: 0,
    max: 30,
    rangeError: "Please type a number from 0 to 30.",
    when: ifNeeds("financial"),
  },
  {
    kind: "choice",
    id: "financialNeed",
    label: "Financial assistance for",
    section: DETAILS,
    prompt: "💰 What would the financial assistance mainly be for?",
    optional: true,
    options: ["Food / daily needs", "Medical", "Education", "Housing / rent", "Emergency / disaster", "Other"],
    columns: 2,
    when: ifNeeds("financial"),
  },
  {
    kind: "choice",
    id: "businessStage",
    label: "Business stage",
    section: DETAILS,
    prompt: "🏪 Which describes you best?",
    options: ["I have a running business", "I want to start a business"],
    columns: 1,
    when: ifNeeds("business"),
  },
  {
    kind: "text",
    id: "businessType",
    label: "Business type",
    section: DETAILS,
    prompt: "🛒 What is (or will be) your business?\n(For example: sari-sari store, food stall, online selling)",
    optional: true,
    maxLength: 200,
    when: ifNeeds("business"),
  },
  {
    kind: "choice",
    id: "businessSupport",
    label: "Business support wanted",
    section: DETAILS,
    prompt: "📈 What support would help your business most?",
    optional: true,
    options: ["Capital / loan", "Equipment", "Training / mentoring", "Marketing", "Permits / registration"],
    columns: 2,
    when: ifNeeds("business"),
  },
  {
    kind: "text",
    id: "trainingInterest",
    label: "Training wanted",
    section: DETAILS,
    prompt: "📚 What would you like to learn or study?\n(For example: TESDA welding course, college scholarship)",
    maxLength: 200,
    when: ifNeeds("education"),
  },
  {
    kind: "text",
    id: "otherNeed",
    label: "Other assistance needed",
    section: DETAILS,
    prompt: "🙋 Please describe the other assistance you need.",
    maxLength: 800,
    when: ifNeeds("other"),
  },
  {
    kind: "text",
    id: "situation",
    label: "Situation",
    section: DETAILS,
    prompt: "📝 Lastly, in a few sentences, tell us about your situation and how we can help.",
    optional: true,
    maxLength: 1000,
  },
];
