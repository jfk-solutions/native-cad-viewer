export function parsePageRange(input: string, pageCount: number): number[] {
  const selected = new Set<number>();
  for (const part of input.split(",")) {
    const match = /^(\d+)(?:\s*[-–—]\s*(\d+))?$/u.exec(part.trim());
    if (!match) throw new Error("Enter sheet numbers or ranges separated by commas, for example 1, 3-5.");
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last < first || last > pageCount) {
      throw new Error(`Enter ascending ranges using sheet numbers from 1 to ${pageCount}.`);
    }
    for (let page = first; page <= last; page++) selected.add(page);
  }
  return [...selected].sort((a, b) => a - b);
}
