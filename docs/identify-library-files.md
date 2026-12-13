# Identifying PDFs you already have

Magarr can attach a PDF to a catalogue issue without you opening the file. The PDF stays where it is. Magarr does not move, rename, or rewrite it.

The magazine and the issue must already be in the catalogue. Identification attaches the file to that issue. It does not create a magazine or an issue from a filename.

Open **Magazines → Files**.

| Step | What you do | What Magarr does |
| --- | --- | --- |
| 1 | Add the magazine and its issues to the catalogue | Keeps the title, cover date, issue number, and any ISBN or ISSN already known for that issue |
| 2 | Leave the PDFs in a library folder | Reads them in place. Download-folder copies still use **Library Import** and stay separate from this scan |
| 3 | Click **Refresh & Scan** | Lists PDFs that are not yet registered. One pass covers up to 10,000 files or 30 minutes. A larger folder needs another scan, folder by folder |
| 4 | Click **Identify untracked files** | Reads the filename and the PDF’s own title, subject, keywords, ISBN, ISSN, and page count. It works in batches of 10 until the untracked queue is empty. Click the button again to stop |
| 5 | Leave a confident match alone | Registers that file against the one matching issue and records the hash and page count. The bytes on disk stay the same |
| 6 | Choose the issue yourself when the row says it needs review or is unrecognized | Leaves that file untracked until you pick an existing issue and confirm **Register existing file** |

## When a file is registered on its own

Magarr registers a file only when the evidence points at exactly one catalogue issue. A filename on its own is not enough. A page count on its own is not enough.

| Evidence | Result |
| --- | --- |
| A valid ISBN in the filename or in the PDF metadata matches one issue’s ISBN, and the title does not name a different magazine | Registered |
| The filename and the PDF title, subject, or keywords name the same magazine and the same cover date or issue number | Registered |
| The filename or the PDF metadata names that issue, and a matching ISSN agrees on the same cover date or issue number | Registered |
| The filename or the PDF metadata names that issue, and the page count matches a page count Magarr already stored for that issue | Registered |
| Only the filename, only the PDF title, or only the page count | Left for review |
| The name looks like a pack, a collection, a complete run, or a full year | Left for review |
| The page count disagrees with a copy Magarr already knows, or the ISBN and the title point at different magazines | Left for review |
| Two catalogue issues fit equally well | Left for review |
| The PDF cannot be read | Left for review |
| No catalogue issue matches | Unrecognized. The file stays untracked |

Thousands of new files a week fit the identify button: it keeps going until that scan’s queue is empty. A historical collection of millions is a backlog. Scan one folder, identify it, then scan the next. Magarr still will not invent issues for files it does not already have in the catalogue.
