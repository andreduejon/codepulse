# The v0.27.0 bug hunt

What the bug hunt after v0.27.0 found ([bug-hunt.md](../bug-hunt.md)), and the performance round beside it.

| File | What |
|------|------|
| [bugs.md](bugs.md) | The nine reports merged: 91 bugs with their place, who found them and how to see them, the suspicions, and what no reviewer reached. v0.27.1 fixed severity 8 to 10 and the five two reviewers found, v0.27.2 severity 5 to 7, v0.27.3 severity 1 to 4. |
| [perf-memory.md](perf-memory.md) | Memory (GPT). |
| [perf-loading.md](perf-loading.md) | Loading times (Gemini). |
| [perf-cpu.md](perf-cpu.md) | CPU (Fable). |

The performance findings that were bugs (memory kept or growing without limit, a file list that checked every row on
each key) were fixed in v0.27.2. The improvements are planned in [ROADMAP.md](../../ROADMAP.md).

The reviewers' own reports and the tests they wrote as evidence were in a scratch folder that is gone: a path under
`$B` in these files no longer leads anywhere. A fix writes its own test.
