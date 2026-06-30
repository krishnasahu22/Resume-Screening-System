import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useRef, useState, useMemo } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Toaster } from "@/components/ui/sonner";
import { extractResumeText } from "@/lib/resume-parser";
import {
  screenResume,
  type ScreeningResult,
} from "@/lib/screening.functions";
import { Loader2, Upload, X, FileText, FileSearch, Files } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Smart Resume Intelligence — AI Screening" },
      {
        name: "description",
        content:
          "AI-powered resume screening. Paste a job description, drop resumes, get ranked candidates with skills, contact details, and experience extracted instantly.",
      },
      {
        property: "og:title",
        content: "Smart Resume Intelligence — AI Screening",
      },
      {
        property: "og:description",
        content:
          "Paste a job description, drop resumes, get ranked candidates instantly.",
      },
    ],
  }),
  component: Index,
});

type PendingFile = { file: File; id: string };

type RowState =
  | { status: "pending"; filename: string; file: File }
  | { status: "parsing"; filename: string; progress: number; file: File }
  | { status: "scoring"; filename: string; progress: number; file: File }
  | { status: "done"; filename: string; result: ScreeningResult }
  | { status: "error"; filename: string; error: string; file: File };

const CONCURRENCY = 3;
const MAX_FILES = 50;
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const ACCEPTED_EXT = [".pdf", ".docx", ".txt"] as const;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatEta(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `~${sec}s left`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `~${m}m ${s}s left`;
}

function friendlyError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("password"))
    return "This PDF is password-protected. Remove the password and try again.";
  if (lower.includes("invalid pdf") || lower.includes("corrupt"))
    return "The file looks corrupted or isn't a valid document.";
  if (lower.includes("extract enough text"))
    return "Couldn't read text — this may be a scanned image. Try a text-based PDF.";
  if (lower.includes("network") || lower.includes("failed to fetch"))
    return "Network hiccup. Check your connection and retry.";
  if (lower.includes("rate") || lower.includes("429"))
    return "AI is busy right now. Wait a moment and retry.";
  if (lower.includes("unauthorized") || lower.includes("401"))
    return "Couldn't reach the AI service. Refresh and try again.";
  return message;
}

function Index() {
  const screen = useServerFn(screenResume);
  const [jd, setJd] = useState("");
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [rows, setRows] = useState<RowState[]>([]);
  const [running, setRunning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileStartTimesRef = useRef<Map<string, number>>(new Map());
  const smoothedDurationRef = useRef<number | null>(null);
  const samplesRef = useRef<number>(0);
  const ETA_ALPHA = 0.4;
  const recordDuration = (ms: number) => {
    const prev = smoothedDurationRef.current;
    smoothedDurationRef.current =
      prev == null ? ms : ETA_ALPHA * ms + (1 - ETA_ALPHA) * prev;
    samplesRef.current += 1;
  };

  const addFiles = useCallback(
    (incoming: FileList | File[]) => {
      const all = Array.from(incoming);
      const accepted: File[] = [];
      const rejected: { name: string; reason: string }[] = [];
      const seen = new Set(files.map((f) => `${f.file.name}:${f.file.size}`));

      for (const f of all) {
        const n = f.name.toLowerCase();
        const ext = ACCEPTED_EXT.find((e) => n.endsWith(e));
        if (!ext) {
          rejected.push({ name: f.name, reason: "unsupported type" });
          continue;
        }
        if (f.size === 0) {
          rejected.push({ name: f.name, reason: "empty file" });
          continue;
        }
        if (f.size > MAX_FILE_SIZE) {
          rejected.push({
            name: f.name,
            reason: `over ${formatBytes(MAX_FILE_SIZE)} (${formatBytes(f.size)})`,
          });
          continue;
        }
        const key = `${f.name}:${f.size}`;
        if (seen.has(key)) {
          rejected.push({ name: f.name, reason: "duplicate" });
          continue;
        }
        seen.add(key);
        accepted.push(f);
      }

      const remaining = MAX_FILES - files.length;
      const trimmed = accepted.slice(0, Math.max(0, remaining));
      const overflow = accepted.length - trimmed.length;

      if (trimmed.length > 0) {
        setFiles((prev) => [
          ...prev,
          ...trimmed.map((file) => ({
            file,
            id: `${file.name}-${file.size}-${crypto.randomUUID()}`,
          })),
        ]);
        toast.success(
          `Added ${trimmed.length} ${trimmed.length === 1 ? "file" : "files"}.`,
        );
      }
      if (overflow > 0) {
        toast.warning(
          `${overflow} skipped — limit is ${MAX_FILES} files per batch.`,
        );
      }
      for (const r of rejected.slice(0, 4)) {
        toast.error(`${r.name}: ${r.reason}`);
      }
      if (rejected.length > 4) {
        toast.error(`+${rejected.length - 4} more files skipped.`);
      }
    },
    [files],
  );

  const removeFile = (id: string) =>
    setFiles((prev) => prev.filter((f) => f.id !== id));

  const updateRow = (filename: string, next: RowState) =>
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.filename === filename);
      if (idx === -1) return [...prev, next];
      const copy = prev.slice();
      copy[idx] = next;
      return copy;
    });

  const processOne = useCallback(
    async (file: File, jobDescription: string) => {
      const filename = file.name;
      const startTime = Date.now();
      fileStartTimesRef.current.set(filename, startTime);
      let progressTimer: ReturnType<typeof setInterval> | null = null;
      try {
        updateRow(filename, { status: "parsing", filename, progress: 10, file });
        let p = 10;
        progressTimer = setInterval(() => {
          p = Math.min(p + 8, 60);
          updateRow(filename, { status: "parsing", filename, progress: p, file });
        }, 250);
        const text = await extractResumeText(file);
        if (progressTimer) clearInterval(progressTimer);
        progressTimer = null;
        if (!text || text.length < 30) {
          throw new Error("Could not extract enough text from the file.");
        }
        updateRow(filename, { status: "scoring", filename, progress: 70, file });
        let sp = 70;
        progressTimer = setInterval(() => {
          sp = Math.min(sp + 4, 95);
          updateRow(filename, { status: "scoring", filename, progress: sp, file });
        }, 400);
        const result = await screen({
          data: { jobDescription, resumeText: text, filename },
        });
        if (progressTimer) clearInterval(progressTimer);
        progressTimer = null;
        updateRow(filename, { status: "done", filename, result });
        recordDuration(Date.now() - startTime);
      } catch (err) {
        if (progressTimer) clearInterval(progressTimer);
        const raw = err instanceof Error ? err.message : String(err);
        const message = friendlyError(raw);
        updateRow(filename, { status: "error", filename, error: message, file });
        recordDuration(Date.now() - startTime);
        toast.error(filename, { description: message });
      }
    },
    [screen],
  );

  const handleRun = async () => {
    if (!jd.trim()) {
      toast.error("Add a job description first.");
      return;
    }
    if (files.length === 0) {
      toast.error("Upload at least one resume.");
      return;
    }
    fileStartTimesRef.current.clear();
    smoothedDurationRef.current = null;
    samplesRef.current = 0;
    setRunning(true);
    setRows(
      files.map(
        (f) =>
          ({ status: "pending", filename: f.file.name, file: f.file }) as RowState,
      ),
    );

    const queue = files.map((f) => f.file);
    const worker = async () => {
      while (queue.length) {
        const file = queue.shift();
        if (!file) return;
        await processOne(file, jd);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker),
    );
    setRunning(false);
  };

  const retryRow = useCallback(
    async (file: File) => {
      if (!jd.trim()) {
        toast.error("Job description is empty — can't retry.");
        return;
      }
      setRunning(true);
      await processOne(file, jd);
      setRunning(false);
    },
    [jd, processOne],
  );

  const skipRow = useCallback((filename: string) => {
    setRows((prev) => prev.filter((r) => r.filename !== filename));
  }, []);

  const retryAllFailed = useCallback(async () => {
    if (!jd.trim()) {
      toast.error("Job description is empty — can't retry.");
      return;
    }
    const failed = rows.filter(
      (r): r is Extract<RowState, { status: "error" }> => r.status === "error",
    );
    if (failed.length === 0) return;
    setRunning(true);
    const queue = failed.map((r) => r.file);
    const worker = async () => {
      while (queue.length) {
        const file = queue.shift();
        if (!file) return;
        await processOne(file, jd);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, failed.length) }, worker),
    );
    setRunning(false);
  }, [jd, processOne, rows]);


  const reset = () => {
    setFiles([]);
    setRows([]);
    setJd("");
    fileStartTimesRef.current.clear();
    smoothedDurationRef.current = null;
    samplesRef.current = 0;
  };

  const sortedRows = useMemo(
    () =>
      [...rows].sort((a, b) => {
        const score = (r: RowState) =>
          r.status === "done" ? r.result.score : -1;
        const rank = (r: RowState) =>
          r.status === "done" ? 0 : r.status === "error" ? 2 : 1;
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        return score(b) - score(a);
      }),
    [rows],
  );

  const candidatesCount = sortedRows.filter((r) => r.status === "done").length;
  const failedCount = sortedRows.filter((r) => r.status === "error").length;
  const isLive = running;

  const totalInQueue = rows.length;
  const activeCount = rows.filter(
    (r) => r.status === "pending" || r.status === "parsing" || r.status === "scoring",
  ).length;
  const overallProgress =
    totalInQueue === 0
      ? 0
      : rows.reduce((sum, r) => {
          if (r.status === "done" || r.status === "error") return sum + 100;
          if (r.status === "parsing" || r.status === "scoring") return sum + r.progress;
          return sum;
        }, 0) / totalInQueue;

  const avgDurationMs = useMemo(() => {
    return smoothedDurationRef.current ?? 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const eta = useMemo(() => {
    if (!avgDurationMs || !running) return "";
    const remaining = rows.filter(
      (r) => r.status === "pending" || r.status === "parsing" || r.status === "scoring",
    ).length;
    if (remaining === 0) return "";
    const etaSec = Math.round((remaining * avgDurationMs) / 1000);
    if (etaSec < 60) return `~${etaSec}s remaining`;
    const min = Math.floor(etaSec / 60);
    const sec = etaSec % 60;
    return `~${min}m ${sec}s remaining`;
  }, [rows, running, avgDurationMs]);

  return (
    <div className="min-h-screen w-full bg-slate-50 flex items-start justify-center p-6 md:p-12">
      <Toaster richColors position="top-right" />
      <div className="w-full max-w-6xl">
        {/* HERO */}
        <header className="mb-12 text-center">
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight text-slate-900 mb-6">
            Smart resume <span className="text-blue-600">intelligence</span>
          </h1>
          <p className="mx-auto max-w-xl text-sm md:text-base text-slate-500 leading-relaxed">
            Paste a job description, drop in resumes, and get a ranked
            shortlist — with skills, contact details, and experience extracted
            automatically.
          </p>

          <div className="mt-10 flex flex-wrap justify-center gap-4 md:gap-12">
            <Stat label="Processed" value="12,840" />
            <Divider />
            <Stat label="Time Saved" value="84%" accent />
            <Divider />
            <Stat label="Accuracy" value="99.2%" />
          </div>
        </header>

        {/* QUEUE STATUS */}
        {totalInQueue > 0 && (
          <QueueStatus
            total={totalInQueue}
            remaining={activeCount}
            progress={overallProgress}
            done={candidatesCount}
            failed={failedCount}
            live={isLive}
            eta={eta}
          />
        )}

        {/* PANELS */}
        <div className="grid lg:grid-cols-2 gap-8 items-start">
          {/* 01 — Job Setup */}
          <Panel>
            <PanelHeader
              index="01"
              title="Job Setup"
              indexTone="primary"
              right={
                <span className="text-[10px] font-mono font-medium text-blue-600 px-2 py-1 bg-blue-50 rounded uppercase tracking-tight">
                  {jd.trim() ? "Configuration active" : "Awaiting input"}
                </span>
              }
            />

            <div className="p-6 space-y-6">
              <Field label="Role description">
                <Textarea
                  value={jd}
                  onChange={(e) => setJd(e.target.value)}
                  placeholder="Paste the full job description. The AI will extract required skills and weight candidates accordingly…"
                  className="mt-2 min-h-40 rounded-xl bg-slate-50 border-slate-200 text-sm text-slate-700 leading-relaxed resize-y focus-visible:ring-blue-600"
                  disabled={running}
                />
              </Field>

              <Field label="Resumes">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
                  }}
                  className="mt-2 flex min-h-32 w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-sm text-slate-500 transition-colors hover:border-blue-400 hover:bg-blue-50/40 hover:text-slate-700 disabled:opacity-60"
                  disabled={running}
                >
                  <div className="mb-2 grid h-9 w-9 place-items-center rounded-lg bg-white border border-slate-200 shadow-sm">
                    <Upload className="h-4 w-4 text-slate-500" />
                  </div>
                  <span>
                    Drop <span className="font-semibold text-blue-600">PDFs</span> or click to upload
                  </span>
                  <span className="mt-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    PDF · DOCX · TXT · max {formatBytes(MAX_FILE_SIZE)} each ·
                    up to {MAX_FILES} files
                  </span>
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".pdf,.docx,.txt"
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files) addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />

                {files.length > 0 && (
                  <>
                    <div className="mt-3 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      <span>
                        {files.length} of {MAX_FILES} queued
                      </span>
                      {!running && (
                        <button
                          onClick={() => setFiles([])}
                          className="hover:text-slate-700"
                        >
                          Clear all
                        </button>
                      )}
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {files.map((f) => (
                        <li
                          key={f.id}
                          className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                        >
                          <span className="flex min-w-0 items-center gap-2 truncate text-slate-700">
                            <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                            <span className="truncate">{f.file.name}</span>
                            <span className="shrink-0 font-mono text-[10px] uppercase text-slate-400">
                              {formatBytes(f.file.size)}
                            </span>
                          </span>
                          {!running && (
                            <button
                              onClick={() => removeFile(f.id)}
                              className="ml-2 shrink-0 text-slate-400 hover:text-slate-700"
                              aria-label={`Remove ${f.file.name}`}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Field>
            </div>

            <div className="p-6 bg-slate-50/80 border-t border-slate-100 flex items-center gap-3">
              <Button
                onClick={handleRun}
                disabled={running}
                className="flex-1 py-3 h-auto bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl shadow-lg shadow-blue-200 active:scale-[0.98] transition-all"
              >
                {running && <Loader2 className="h-4 w-4 animate-spin" />}
                {running ? "Scanning resumes…" : "Scan resumes"}
              </Button>
              {(rows.length > 0 || files.length > 0) && !running && (
                <Button
                  variant="outline"
                  onClick={reset}
                  className="h-auto py-3 rounded-xl border-slate-200 text-slate-600"
                >
                  Reset
                </Button>
              )}
            </div>
          </Panel>

          {/* 02 — Candidates */}
          <Panel>
            <PanelHeader
              index="02"
              title="Candidates"
              indexTone="dark"
              right={
                <div className="flex items-center gap-3">
                  {failedCount > 0 && !running && (
                    <button
                      onClick={retryAllFailed}
                      className="text-[10px] font-mono uppercase tracking-wider text-blue-600 hover:text-blue-700 cursor-pointer"
                    >
                      Retry {failedCount} failed
                    </button>
                  )}
                  <div className="flex items-center gap-2">
                    <span
                      className={
                        "w-2 h-2 rounded-full " +
                        (isLive
                          ? "bg-green-500 animate-pulse"
                          : failedCount > 0
                            ? "bg-red-500"
                            : candidatesCount > 0
                              ? "bg-blue-500"
                              : "bg-slate-300")
                      }
                    />
                    <span className="text-[10px] font-mono text-slate-500 uppercase tracking-wider">
                      {isLive
                        ? "Live scanning"
                        : candidatesCount > 0 || failedCount > 0
                          ? `${candidatesCount} ranked${failedCount ? ` · ${failedCount} failed` : ""}`
                          : "Idle"}
                    </span>
                  </div>
                </div>
              }
            />


            {sortedRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
                <div className="mb-4 grid h-12 w-12 place-items-center rounded-xl border border-slate-200 bg-slate-50">
                  <FileSearch className="h-5 w-5 text-slate-400" />
                </div>
                <p className="text-sm font-semibold text-slate-900">
                  No candidates yet
                </p>
                <p className="mt-1 max-w-xs text-xs text-slate-500 leading-relaxed">
                  Upload resumes and set a job description, then hit Scan to
                  start screening.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {sortedRows.map((row, i) => (
                  <ResultRow
                    key={row.filename}
                    row={row}
                    rank={i + 1}
                    busy={running}
                    onRetry={retryRow}
                    onSkip={skipRow}
                    avgDurationMs={avgDurationMs}
                    startedAt={fileStartTimesRef.current.get(row.filename)}
                  />
                ))}
              </div>

            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

/* ---------- Atoms ---------- */

function Stat({
  value,
  label,
  accent,
}: {
  value: string;
  label: string;
  accent?: boolean;
}) {
  return (
    <div className="flex flex-col items-center">
      <span className="text-[11px] font-medium text-slate-500 uppercase tracking-widest mb-1">
        {label}
      </span>
      <span
        className={
          "text-3xl font-bold " + (accent ? "text-blue-600" : "text-slate-900")
        }
      >
        {value}
      </span>
    </div>
  );
}

function Divider() {
  return <div className="w-px h-12 bg-slate-200 hidden md:block" />;
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xl shadow-slate-200/50 overflow-hidden">
      {children}
    </div>
  );
}

function PanelHeader({
  index,
  title,
  right,
  indexTone,
}: {
  index: string;
  title: string;
  right?: React.ReactNode;
  indexTone: "primary" | "dark";
}) {
  return (
    <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
      <div className="flex items-center gap-3">
        <span
          className={
            "flex items-center justify-center w-8 h-8 rounded-full text-white text-xs font-bold " +
            (indexTone === "primary" ? "bg-blue-600" : "bg-slate-800")
          }
        >
          {index}
        </span>
        <h2 className="font-semibold text-slate-800">{title}</h2>
      </div>
      {right}
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
        {label}
      </label>
      {children}
    </div>
  );
}

/* ---------- Candidate row ---------- */

function ResultRow({
  row,
  rank,
  busy,
  onRetry,
  onSkip,
  avgDurationMs,
  startedAt,
}: {
  row: RowState;
  rank: number;
  busy: boolean;
  onRetry: (file: File) => void;
  onSkip: (filename: string) => void;
  avgDurationMs: number;
  startedAt?: number;
}) {
  if (row.status !== "done") {
    const label =
      row.status === "pending"
        ? "Queued"
        : row.status === "parsing"
          ? "Reading file"
          : row.status === "scoring"
            ? "Scoring with AI"
            : "Failed";
    const progress = row.status === "parsing" || row.status === "scoring"
      ? row.progress
      : null;

    let etaText = "";
    if (avgDurationMs > 0) {
      if (row.status === "parsing" || row.status === "scoring") {
        const elapsed = startedAt ? Date.now() - startedAt : 0;
        const remaining = Math.max(0, avgDurationMs - elapsed);
        etaText = formatEta(remaining);
      } else if (row.status === "pending") {
        etaText = formatEta(avgDurationMs);
      }
    }

    return (
      <div className="p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <Avatar initials={initialsFromFilename(row.filename)} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">
                {row.filename}
              </p>
              <p className="font-mono text-xs uppercase tracking-wider text-slate-500">
                {label}
                {progress !== null ? ` · ${progress}%` : ""}
              </p>
            </div>
          </div>
          <div className="shrink-0 text-right">
            {row.status === "error" ? (
              <div className="text-xs font-semibold text-red-600">Failed</div>
            ) : (
              <>
                {etaText && (
                  <div className="font-mono text-[10px] uppercase tracking-wider text-blue-600">
                    {etaText}
                  </div>
                )}
                <Loader2 className="ml-auto mt-1 h-4 w-4 animate-spin text-slate-400" />
              </>
            )}
          </div>
        </div>
        {progress !== null && (
          <Progress
            value={progress}
            className="mt-3 h-1 bg-slate-100 [&>div]:bg-blue-600"
          />
        )}
        {row.status === "error" && (
          <>
            <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">
              {row.error}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onRetry(row.file)}
                className="h-7 rounded-md border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
              >
                Retry
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => onSkip(row.filename)}
                className="h-7 rounded-md text-xs text-slate-500 hover:text-slate-700"
              >
                Skip
              </Button>
            </div>
          </>
        )}

      </div>
    );
  }

  const { result } = row;
  const scoreTone =
    result.score >= 85
      ? "text-blue-600"
      : result.score >= 65
        ? "text-slate-700"
        : "text-slate-400";

  const allCategories = Object.entries(result.skills_by_category).filter(
    ([, v]) => v.length > 0,
  );

  return (
    <Accordion type="single" collapsible>
      <AccordionItem value="x" className="border-0">
        <AccordionTrigger className="p-4 hover:bg-slate-50 hover:no-underline transition-colors group">
          <div className="flex w-full items-center justify-between pr-2">
            <div className="flex items-center gap-4 min-w-0">
              <Avatar
                initials={
                  initialsFromName(result.candidate_name) ||
                  initialsFromFilename(result.filename)
                }
              />
              <div className="min-w-0 text-left">
                <p className="text-sm font-semibold text-slate-900 group-hover:text-blue-600 transition-colors truncate">
                  {result.candidate_name || result.filename}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  {result.experience_years} yr exp · #{rank} of ranked
                </p>
              </div>
            </div>
            <div className="text-right shrink-0 pl-3">
              <div
                className={"text-sm font-mono font-bold " + scoreTone}
              >
                {Math.round(result.score)}%
              </div>
              <div className="text-[10px] uppercase text-slate-400 font-bold">
                Match
              </div>
            </div>
          </div>
        </AccordionTrigger>
        <AccordionContent className="px-4 pb-5">
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-4">
            <p className="text-sm text-slate-700 leading-relaxed">
              {result.summary}
            </p>

            <div className="mt-3">
              <Progress
                value={result.score}
                className="h-1 bg-slate-200 [&>div]:bg-blue-600"
              />
            </div>

            {(result.emails.length > 0 || result.phones.length > 0) && (
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-500">
                {result.emails.map((e) => (
                  <span key={e}>{e}</span>
                ))}
                {result.phones.map((p) => (
                  <span key={p}>{p}</span>
                ))}
              </div>
            )}
          </div>

          {result.matched_skills.length > 0 && (
            <SkillGroup title="Matched" tone="primary">
              {result.matched_skills.map((s) => (
                <Chip key={s} tone="primary">
                  {s}
                </Chip>
              ))}
            </SkillGroup>
          )}

          {result.missing_skills.length > 0 && (
            <SkillGroup title="Gaps" tone="muted">
              {result.missing_skills.map((s) => (
                <Chip key={s} tone="muted">
                  {s}
                </Chip>
              ))}
            </SkillGroup>
          )}

          {allCategories.length > 0 && (
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {allCategories.map(([cat, skills]) => (
                <div key={cat}>
                  <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                    {cat.replace(/_/g, " ")}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {skills.map((s) => (
                      <Chip key={s} tone="muted">
                        {s}
                      </Chip>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

function Avatar({ initials }: { initials: string }) {
  return (
    <div className="w-10 h-10 shrink-0 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 font-bold text-xs uppercase">
      {initials}
    </div>
  );
}

function Chip({
  children,
  tone = "muted",
}: {
  children: React.ReactNode;
  tone?: "primary" | "muted";
}) {
  return (
    <span
      className={
        "px-2.5 py-1 text-[11px] font-medium rounded-full border " +
        (tone === "primary"
          ? "bg-blue-50 border-blue-100 text-blue-700"
          : "bg-slate-100 border-slate-200 text-slate-600")
      }
    >
      {children}
    </span>
  );
}

function QueueStatus({
  total,
  remaining,
  progress,
  done,
  failed,
  live,
  eta,
}: {
  total: number;
  remaining: number;
  progress: number;
  done: number;
  failed: number;
  live: boolean;
  eta?: string;
}) {
  const pct = Math.round(progress);
  return (
    <div className="mb-8 rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-200/50 overflow-hidden">
      <div className="px-6 py-5 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
        <div className="flex items-center gap-3 shrink-0">
          <div className="grid h-10 w-10 place-items-center rounded-full bg-blue-50 border border-blue-100">
            <Files className="h-4 w-4 text-blue-600" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900">
              {live ? "Processing queue" : "Queue complete"}
            </div>
            <div className="text-[11px] text-slate-500">
              {remaining > 0
                ? `${remaining} of ${total} remaining`
                : `${total} files processed`}
              {live && eta && (
                <span className="ml-2 font-mono text-blue-600">{eta}</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Overall progress
            </span>
            <span className="text-sm font-mono font-bold text-slate-900">
              {pct}%
            </span>
          </div>
          <Progress
            value={pct}
            className="h-2 bg-slate-100 [&>div]:bg-blue-600"
          />
        </div>

        <div className="flex items-center gap-5 shrink-0 text-center">
          <div>
            <div className="text-lg font-bold text-slate-900">{done}</div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Scored
            </div>
          </div>
          {failed > 0 && (
            <>
              <div className="w-px h-8 bg-slate-200" />
              <div>
                <div className="text-lg font-bold text-red-600">{failed}</div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  Failed
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function SkillGroup({
  title,
  children,
}: {
  title: string;
  tone?: "primary" | "muted";
  children: React.ReactNode;
}) {
  return (
    <div className="mt-4">
      <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
        {title}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function initialsFromName(name?: string) {
  if (!name) return "";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0] ?? "").join("");
}

function initialsFromFilename(filename: string) {
  const base = filename.replace(/\.[^.]+$/, "");
  const parts = base.split(/[\s_\-.]+/).filter(Boolean).slice(0, 2);
  if (parts.length === 0) return "?";
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("");
}
