// Google AI Studio Standard USD per million tokens, https://aistudio.google.com/docs/pricing
export function geminiApiEquivalent(
  model: string | null,
  day: string,
  input: number,
  cached: number,
  output: number
): number | null {
  const id = model
    ?.trim()
    .toLowerCase()
    .replace(/^(?:google\/|models\/)/, '')
  if (!id) {
    return null
  }
  const standard = (fresh: number, read: number, generated: number) =>
    ((input - cached) * fresh + cached * read + output * generated) / 1_000_000
  if (/^gemini-4-neon(?:-(?:low|medium|high))?$/.test(id)) {
    return standard(3, 0.15, 15)
  }
  if (/^gemini-4-hydrogen(?:-(?:low|medium|high))?$/.test(id)) {
    return standard(1.5, 0.075, 7.5)
  }
  if (/^gemini-3\.8-flash(?:-(?:n|low|medium|high))?$/.test(id)) {
    return day < '2027-01-01' ? standard(0.75, 0.075, 3.75) : standard(1.5, 0.15, 7.5)
  }
  return null
}
