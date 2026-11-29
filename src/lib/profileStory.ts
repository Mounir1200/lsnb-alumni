export type StoryBlocks = { paragraphs: string[] };

/** What the story field suggests: a pupil has no career to tell yet, so they get an example to start from. */
export function storyPlaceholder(role: "alumni" | "student" | null): string {
  return role === "student"
    ? "Ex. : élève en terminale, je m’intéresse à la médecine et à la recherche."
    : "Études, transitions, activité actuelle et ce que vous aimeriez partager.";
}

/**
 * Splits a member's free-text story into paragraphs. Every paragraph is shown
 * at the same size: the words themselves are never changed or reordered.
 */
export function toStoryBlocks(story: string): StoryBlocks {
  return { paragraphs: story.split("\n").map((paragraph) => paragraph.trim()).filter(Boolean) };
}
