import { createServerFn } from "@tanstack/react-start";
import { generateText } from "ai";
import { z } from "zod";
import { createLovableAiGatewayProvider } from "./ai-gateway.server";

const InputSchema = z.object({
  jobDescription: z.string().min(1),
  resumeText: z.string().min(1),
  filename: z.string().min(1),
});

const ResultSchema = z.object({
  score: z.number().min(0).max(100),
  summary: z.string(),
  matched_skills: z.array(z.string()),
  missing_skills: z.array(z.string()),
  skills_by_category: z.object({
    programming: z.array(z.string()),
    frameworks: z.array(z.string()),
    databases: z.array(z.string()),
    cloud_tools: z.array(z.string()),
    data_science: z.array(z.string()),
    soft_skills: z.array(z.string()),
    other: z.array(z.string()),
  }),
  emails: z.array(z.string()),
  phones: z.array(z.string()),
  experience_years: z.number().min(0),
  candidate_name: z.string(),
});

export type ScreeningResult = z.infer<typeof ResultSchema> & {
  filename: string;
};

function extractJson(text: string): unknown {
  let cleaned = text
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();
  const start = cleaned.search(/[{[]/);
  const isArr = start !== -1 && cleaned[start] === "[";
  const end = cleaned.lastIndexOf(isArr ? "]" : "}");
  if (start === -1 || end === -1) throw new Error("No JSON found");
  cleaned = cleaned.substring(start, end + 1);
  try {
    return JSON.parse(cleaned);
  } catch {
    cleaned = cleaned
      .replace(/,\s*}/g, "}")
      .replace(/,\s*]/g, "]")
      .replace(/[\x00-\x1F\x7F]/g, "");
    return JSON.parse(cleaned);
  }
}

function coerce(raw: unknown, filename: string): ScreeningResult {
  const r = (raw ?? {}) as Record<string, unknown>;
  const cat = (r.skills_by_category ?? {}) as Record<string, unknown>;
  const arr = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  const num = (v: unknown, def = 0): number => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : def;
  };
  const candidate = {
    score: Math.max(0, Math.min(100, num(r.score))),
    summary: typeof r.summary === "string" ? r.summary : "",
    matched_skills: arr(r.matched_skills),
    missing_skills: arr(r.missing_skills),
    skills_by_category: {
      programming: arr(cat.programming),
      frameworks: arr(cat.frameworks),
      databases: arr(cat.databases),
      cloud_tools: arr(cat.cloud_tools),
      data_science: arr(cat.data_science),
      soft_skills: arr(cat.soft_skills),
      other: arr(cat.other),
    },
    emails: arr(r.emails),
    phones: arr(r.phones),
    experience_years: Math.max(0, num(r.experience_years)),
    candidate_name:
      typeof r.candidate_name === "string" && r.candidate_name.trim()
        ? r.candidate_name
        : filename.replace(/\.[^.]+$/, ""),
  };
  return { ...ResultSchema.parse(candidate), filename };
}

const SCHEMA_HINT = `{
  "score": 0-100,
  "summary": "1-3 sentence fit summary",
  "matched_skills": ["..."],
  "missing_skills": ["..."],
  "skills_by_category": {
    "programming": ["..."],
    "frameworks": ["..."],
    "databases": ["..."],
    "cloud_tools": ["..."],
    "data_science": ["..."],
    "soft_skills": ["..."],
    "other": ["..."]
  },
  "emails": ["..."],
  "phones": ["..."],
  "experience_years": 0,
  "candidate_name": "..."
}`;

const SKILL_BANK = {
  programming: [
    "javascript",
    "typescript",
    "python",
    "java",
    "c",
    "c++",
    "c#",
    "php",
    "ruby",
    "go",
    "rust",
    "sql",
    "html",
    "css",
  ],
  frameworks: [
    "react",
    "next.js",
    "node.js",
    "express",
    "django",
    "flask",
    "fastapi",
    "spring",
    "asp.net",
    "tailwind",
  ],
  databases: [
    "mysql",
    "postgresql",
    "mongodb",
    "oracle",
    "sqlite",
    "redis",
    "pl/sql",
  ],
  cloud_tools: [
    "aws",
    "azure",
    "gcp",
    "docker",
    "kubernetes",
    "git",
    "github",
    "linux",
  ],
  data_science: [
    "machine learning",
    "deep learning",
    "nlp",
    "pandas",
    "numpy",
    "tableau",
    "power bi",
    "matlab",
  ],
  soft_skills: [
    "communication",
    "teamwork",
    "leadership",
    "adaptability",
    "problem solving",
    "hard working",
  ],
} as const;

function unique(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)));
}

function titleCaseSkill(skill: string) {
  const upper = new Set(["c", "c++", "c#", "sql", "html", "css", "aws", "gcp", "nlp"]);
  if (upper.has(skill)) return skill.toUpperCase();
  return skill
    .split(" ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function extractKeywords(text: string) {
  return unique(
    text
      .toLowerCase()
      .match(/[a-z][a-z0-9+#.\-/]{1,}/g)
      ?.filter((word) => word.length > 2 || ["c", "go"].includes(word)) ?? [],
  );
}

function includesSkill(text: string, skill: string) {
  const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9+#])${escaped}([^a-z0-9+#]|$)`, "i").test(text);
}

function basicResumeScreen(data: z.infer<typeof InputSchema>, reason?: string): ScreeningResult {
  const resume = data.resumeText;
  const resumeLower = resume.toLowerCase();
  const jdKeywords = extractKeywords(data.jobDescription).filter(
    (word) =>
      ![
        "the",
        "and",
        "for",
        "with",
        "from",
        "this",
        "that",
        "role",
        "candidate",
        "experience",
      ].includes(word),
  );

  const matchedKeywords = jdKeywords.filter((word) => includesSkill(resumeLower, word));
  const missingKeywords = jdKeywords.filter((word) => !includesSkill(resumeLower, word));
  const coverage = jdKeywords.length ? matchedKeywords.length / jdKeywords.length : 0.35;

  const skills_by_category = {
    programming: SKILL_BANK.programming.filter((skill) => includesSkill(resumeLower, skill)).map(titleCaseSkill),
    frameworks: SKILL_BANK.frameworks.filter((skill) => includesSkill(resumeLower, skill)).map(titleCaseSkill),
    databases: SKILL_BANK.databases.filter((skill) => includesSkill(resumeLower, skill)).map(titleCaseSkill),
    cloud_tools: SKILL_BANK.cloud_tools.filter((skill) => includesSkill(resumeLower, skill)).map(titleCaseSkill),
    data_science: SKILL_BANK.data_science.filter((skill) => includesSkill(resumeLower, skill)).map(titleCaseSkill),
    soft_skills: SKILL_BANK.soft_skills.filter((skill) => includesSkill(resumeLower, skill)).map(titleCaseSkill),
    other: [] as string[],
  };

  const allKnownSkills = unique(Object.values(skills_by_category).flat());
  const emails = unique(resume.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []);
  const phones = unique(
    resume.match(/(?:\+?\d[\d\s().-]{7,}\d|\d{5}X{2,}\d+)/gi)?.map((phone) => phone.trim()) ?? [],
  );
  const lines = resume
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const candidateName =
    lines.find(
      (line) =>
        /^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}$/.test(line) &&
        !/resume|curriculum|email|mobile|phone/i.test(line),
    ) ?? data.filename.replace(/\.[^.]+$/, "");
  const yearMatches = resume.match(/(?:19|20)\d{2}/g)?.map(Number) ?? [];
  const experience_years = yearMatches.length >= 2 ? Math.max(0, Math.min(30, Math.max(...yearMatches) - Math.min(...yearMatches))) : 0;
  const score = Math.round(Math.min(95, Math.max(5, coverage * 80 + Math.min(allKnownSkills.length, 8) * 2)));

  return coerce(
    {
      score,
      summary: reason
        ? `AI analysis was unavailable, so this uses a basic keyword match. ${matchedKeywords.length} job keywords matched and ${missingKeywords.length} were missing.`
        : `${matchedKeywords.length} job keywords matched and ${missingKeywords.length} were missing based on the resume text.`,
      matched_skills: unique([...matchedKeywords.map(titleCaseSkill), ...allKnownSkills]).slice(0, 18),
      missing_skills: missingKeywords.map(titleCaseSkill).slice(0, 12),
      skills_by_category,
      emails,
      phones,
      experience_years,
      candidate_name: candidateName,
    },
    data.filename,
  );
}

export const screenResume = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => InputSchema.parse(data))
  .handler(async ({ data }): Promise<ScreeningResult> => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) return basicResumeScreen(data, "Missing AI key");

    const gateway = createLovableAiGatewayProvider(key);
    const resumeText = data.resumeText.slice(0, 18000);
    const jobDescription = data.jobDescription.slice(0, 6000);

    const system = `You are an expert technical recruiter. Analyze the candidate's resume against the job description and return ONLY a single JSON object — no prose, no markdown, no code fences. The JSON MUST match this shape exactly:\n${SCHEMA_HINT}\nScore 0-100 reflects semantic fit (required skills coverage, experience depth, relevance). Use [] for unknown arrays, 0 for unknown numbers, and the filename (without extension) if the candidate name is unclear.`;
    const prompt = `JOB DESCRIPTION:\n${jobDescription}\n\n---\n\nRESUME (filename: ${data.filename}):\n${resumeText}`;

    const models = [
      "google/gemini-3-flash-preview",
      "google/gemini-2.5-flash",
    ];

    let lastErr: unknown;
    for (const model of models) {
      try {
        const { text } = await generateText({
          model: gateway(model),
          system,
          prompt,
        });
        const parsed = extractJson(text);
        return coerce(parsed, data.filename);
      } catch (err) {
        lastErr = err;
      }
    }
    console.error("screenResume failed", lastErr);
    return basicResumeScreen(data, "AI response could not be parsed");
  });
