// Chapter 4: tidying text that people and models write, before anyone else sees it.

/** Removes control and direction-changing characters, squeezes the spaces and cuts it to `max` characters. */
export function cleanText(text: string, max: number): string {
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
