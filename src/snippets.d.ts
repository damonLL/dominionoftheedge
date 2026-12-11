// Code excerpts from the real source, extracted at build time by tools/snippets.ts.
declare module "virtual:snippets" {
  const snippets: Record<string, { file: string; line: number; code: string }>;
  export default snippets;
}
