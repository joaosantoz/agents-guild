export const code = 'const seen = new Map<string, Promise<string>>();\n\nexport function readOnce(path: string) {\n\tconst known = seen.get(path) ?? readFile(path, "utf8").then((text) => text.trimEnd()); // **WEB-1**\n  return known;  \n}';
const page = "https://example.com/guide/import/files?page=2#order-of-reading-and-what-to-do-when-a-file-changes";

// Every kind that a message can have.
export const formatted = `# What I found

The import reads **each file twice**, so a big folder takes *double* the time. The cause is in \`readFolder\`.

## Next steps

3. Read each file once, and keep it in \`cache\`
   - only while the import runs
   - never on the disk
4. Write the result in WEB-1

\`\`\`ts
${code}
\`\`\`

To try it:

\`\`\`
npm run import -- ./samples
\`\`\`

| Folder | Files | Before | After | What is still slow | Who looks at it | When it will be ready |
|---|--:|--:|--:|---|:-:|---|
| samples | 120 | 2.1 s | 1.0 s | Nothing | maple | today |
| orchard | 1,200 | 21.4 s | 10.8 s | The three pictures of more than 40 MB | pebble | tomorrow, after the pictures |

> A file that changes while the import runs is read again.

- [x] Tests pass
- [ ] Try it with the big folder

It is in [the guide](${page}), in [PR 158](https://example.com/pull/158), and here: https://example.org/a

---

These stay as text: <b>not bold</b>, [a note](file:///notes.txt), **not closed.`;
