// Today page wording (build map stage 7).
export function reasonWords(reason: string): string {
  return reason.replace(/\s*\(subject \d+ \+ recency \d+ = \d+\)\s*$/, "");
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Under the list: what waits on Unfetched (stage 14), or null when nothing does. */
export function waitingLine(papers: number, pages: number): string | null {
  if (papers + pages === 0) return null;
  const parts = [
    papers ? count(papers, "paper", "papers") : "",
    pages ? count(pages, "page to paste", "pages to paste") : "",
  ].filter(Boolean);
  return `${papers + pages} waiting on Unfetched (${parts.join(", ")}).`;
}

export function pointsLine(
  subject: number | null | undefined,
  recency: number | null | undefined,
): string | null {
  if (subject == null || recency == null) return null;
  return `subject ${subject} + recency ${recency} = ${subject + recency} points`;
}

const FALL_CAUSES: Record<string, string> = {
  read: "you read it",
  skipped: "you skipped it",
  outscored: "outscored by newer saves",
  subject_full: "its subject already has two picks",
  too_long: "longer than your budget",
  gone: "no longer in the pile",
};

export function fallenOffWords(row: {
  cause: string;
  points_before: number;
  points_after: number | null;
}): { cause: string; points: string } {
  const before = Math.round(row.points_before);
  return {
    cause: FALL_CAUSES[row.cause] ?? row.cause,
    points:
      row.points_after == null
        ? `was ${before} points`
        : `${before} → ${row.points_after} points`,
  };
}
