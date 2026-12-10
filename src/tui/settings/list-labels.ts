/** A list's row labels from what an entry is: `New job` adds one, `Job #` stands for each (`Job #1`, `Job #2`…). */
export const listLabels = (noun: string) => ({
  adder: `New ${noun}`,
  entry: `${noun.charAt(0).toUpperCase()}${noun.slice(1)} #`,
});
