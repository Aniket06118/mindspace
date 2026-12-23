const LEVEL = { Easy: "Easy", Med: "Medium", Medium: "Medium", Hard: "Hard" };

/** Splits a plan line for the table: "New: Two Sum #1 [Easy]" is problem "1. Two Sum", type New, level Easy. */
export function readProblem(line) {
  let [, type, hint, name] = line.match(/^([A-Z][A-Za-z0-9 ]{1,22}?)(?: \(([^)]*)\))?: (.+)$/s) ?? [null, "Task", "", line];
  if (type === "CHECKPOINT") type = "Checkpoint";
  // Only a line about exactly one problem is taken apart. Anything else is shown as it was written.
  const [, title, number, level] = name.match(/^([^#]+) #(\d+) \[(Easy|Med|Medium|Hard)\]$/) ?? [];
  return title ? { type, hint, name: `${number}. ${title}`, level: LEVEL[level] } : { type, hint, name, level: "" };
}
