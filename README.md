<div align="center">

# 📋 BriefReady

### See what your client *actually* agreed to

Paste a vague client message. Get a brief where every agreed point has the client's own words behind it.

![Next.js](https://img.shields.io/badge/Next.js-16-18181B?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-006B63?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Zod](https://img.shields.io/badge/Zod-4-3E67B1?logo=zod&logoColor=white)
![Groq](https://img.shields.io/badge/AI-Groq-9B4500)

[🎬 Demo](#-demo) · [📸 Screens](#-screens) · [✨ Features](#-what-you-can-do) · [⚡ Quick start](#-quick-start) · [🔁 Flow](#-how-it-works) · [💡 Three ideas](#-three-ideas) · [🏗️ Architecture](#️-architecture) · [🗂️ Files](#️-how-the-files-connect) · [🎨 Theme](#-theme) · [⚠️ Limits](#️-limits)

<img src="docs/assets/quote-check.svg" alt="A client message with each proven phrase highlighted" width="800">

</div>

> [!IMPORTANT]
> **The one rule:** no matching quote, no "Confirmed". The AI only proposes. Plain code checks that the words are really there.

## 🎯 In 30 seconds

| 😵 The problem | ✅ What BriefReady does | 🙋 Who it is for |
| --- | --- | --- |
| "I need a modern website, soon" hides a dozen guesses | Sorts what was said, what is unclear and what is missing | Freelancers, small agencies and student teams, before they name a price |

Built for the **BuildWithBold** hackathon by team **Goated**.

## 🎬 Demo

<div align="center">

<a href="docs/assets/ad.mp4"><img src="docs/assets/demo.gif" alt="BriefReady ad: a vague client message becomes a quote-checked brief" width="800"></a>

**[▶️ Watch the ad with voiceover (38 s)](docs/assets/ad.mp4)** · **[🎥 Watch the full walkthrough (2 min 9 s)](docs/assets/demo.mp4)**

</div>

The walkthrough scrolls the whole home page, then uses the tool with a made-up client and real AI calls: paste, check and approve, questions, client reply, checklist, brief and copy. The voiceover in the ad was generated with a text-to-speech AI (Google Gemini).

## 📸 Screens

Taken with the built-in example and made-up client names (no AI call).

<table>
<tr>
<td width="50%" valign="top"><a href="docs/assets/screens/1-home.jpg"><img src="docs/assets/screens/1-home.jpg" alt="Home page"></a><br><p align="center"><b>Home page</b></p></td>
<td width="50%" valign="top"><a href="docs/assets/screens/2-dashboard.jpg"><img src="docs/assets/screens/2-dashboard.jpg" alt="Client folders"></a><br><p align="center"><b>Client dashboard and project folders</b></p></td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/assets/screens/3-analysis.jpg"><img src="docs/assets/screens/3-analysis.jpg" alt="Every point with its quote"></a><br><p align="center"><b>Every point with its quote</b></p></td>
<td width="50%" valign="top"><a href="docs/assets/screens/4-questions.jpg"><img src="docs/assets/screens/4-questions.jpg" alt="Questions to ask, by priority"></a><br><p align="center"><b>Questions to ask, by priority</b></p></td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/assets/screens/5-reply.jpg"><img src="docs/assets/screens/5-reply.jpg" alt="An unsure reply waits for you"></a><br><p align="center"><b>An unsure reply waits for you</b></p></td>
<td width="50%" valign="top"><a href="docs/assets/screens/6-brief.jpg"><img src="docs/assets/screens/6-brief.jpg" alt="The brief, ready to copy"></a><br><p align="center"><b>The brief, ready to copy</b></p></td>
</tr>
</table>

## ✨ What you can do

| | Feature | In plain words |
| :-: | --- | --- |
| 🔍 | **Quote check** | Every point shows the client's exact words. No quote, no point. |
| 🗂️ | **Client dashboard** | Folders for each client, with their projects inside. Each project shows whether it is ready to quote, needs review or is blocked. |
| ✅ | **Review** | Approve, edit or remove each point. |
| 💬 | **Questions and replies** | Sorted by priority. Paste the client's answer and approve each change. |
| ⏳ | **Unsure changes wait** | "Maybe 25,000" is held as a question. The agreed amount stays until it is confirmed. |
| 📝 | **Checklist and brief** | Built from agreed points, editable and ready to copy. |
| 📊 | **Readiness and history** | What still blocks a price, and every change that was made. |
| 📥 | **Import** | Load an exported WhatsApp chat (.txt) or a saved email (.eml) and pick the client's messages. |
| 📤 | **Send questions** | Opens WhatsApp or your email app with the questions filled in. You press send. |

## ⚡ Quick start

You need Node.js 22.12 or newer and npm.

```bash
npm install
cp .env.example .env.local   # PowerShell: Copy-Item .env.example .env.local
```

Add your key from the Groq console (console.groq.com) to `.env.local`:

```
GROQ_API_KEY=your-key
GROQ_MODEL=              # optional, a default is used when empty
```

```bash
npm run dev         # http://localhost:3000
npm test            # engine, storage, contracts and API (AI faked)
npm run lint
npm run typecheck
npm run build       # production build
npm start           # serve the build
```

> [!TIP]
> No key yet? Start the app and press **See an example**. It runs the whole flow on a made-up restaurant message.

## 🔁 How it works

<div align="center"><img src="docs/assets/flow.svg" alt="Paste, check, ask, approve" width="800"></div>

<details>
<summary><b>🔍 See every step, including what happens to a bad quote</b></summary>

```mermaid
flowchart TD
    Z["Import a chat or email file (optional)"] --> A
    A["1. Paste the client's message"] --> B["POST /api/analyse"]
    B --> C["AI proposes points and questions, each with a quote"]
    C --> D{"Is the quote really in the message?"}
    D -- No --> E["Set aside and shown as a warning"]
    D -- Yes --> F["2. Requirement analysis: you review each point"]
    F --> G["3. Follow-up questions, most urgent first"]
    G --> H["Copy the questions and send them yourself"]
    H --> I["Paste the client's reply"]
    I --> J["POST /api/reply"]
    J --> K["Proposed changes with quotes"]
    K --> L{"Do you approve?"}
    L -- Ticked --> F
    L -- "Client was unsure" --> W["Held as a question until they confirm"]
    W --> I
    L -- Unticked --> M["Nothing changes"]
```

</details>

### 🚦 The five kinds of point

| | Kind | Meaning |
| :-: | --- | --- |
| 🟢 | **Confirmed** | The client clearly asked for it, and the quote is in the message |
| 🟡 | **Unclear** | Vague, hedged ("maybe", "later") or flagged for your check |
| 🔴 | **Missing** | Needed for a price, but the message does not say |
| ⚪ | **Excluded** | The client said they do not want it |
| 🔵 | **Suggested** | An AI idea the client did not ask for |

A point is **agreed** only after *you* accept it. Wording you edit is marked as yours, not the client's.

## 💡 Three ideas

| | Name | In plain words | Code |
| :-: | --- | --- | --- |
| 🔄 | **ClarifyLoop** | Client replies, you see what would change, you tick what to keep. Old points stay in history. | `engine/proposal.ts` |
| 🕸️ | **DecisionGraph** | One answer can switch other questions on, off or back open, without another AI call. | `engine/dependencies.ts` |
| 🛡️ | **ScopeGuard** | Finds what was left out and puts price-blocking questions first. | `engine/gaps.ts`, `engine/scopeguard.ts` |

> [!NOTE]
> DecisionGraph rules currently come from the AI's draft, so many projects have none.

## 🏗️ Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI["Screens<br/>features/workspace"]
        UIKIT["UI parts<br/>components/ui"]
        ENG["Engine<br/>lib/engine"]
        STORE["Storage<br/>lib/storage"]
        LS[("localStorage")]
    end
    subgraph Server
        API["Routes<br/>app/api"]
        SRV["Request handling<br/>lib/server"]
        AI["AI adapter<br/>lib/ai"]
    end
    GROQ["Groq API"]

    UI --> UIKIT
    UI --> ENG
    UI --> STORE --> LS
    UI -- "JSON" --> API --> SRV
    SRV --> AI --> GROQ
    SRV --> ENG
```

**Five rules the design keeps**

- 🤖 **The AI only drafts.** Its output is checked against Zod schemas, then against the message text. It never sets IDs, quote positions or approval.
- 🧱 **The engine is pure.** `lib/engine` has no React, network, storage or clock, so the same code runs in the browser and on the server.
- 📜 **One contract.** `lib/contracts` defines the data model and API shapes used by every layer.
- 🧾 **Changes are commands.** The project is never edited directly; each change adds a revision and a new version.
- 🔐 **The key stays on the server.** The browser never calls the AI provider.

Data model and API shapes: [docs/contracts.md](docs/contracts.md).

## 🗂️ How the files connect

```mermaid
flowchart LR
    PAGE["app/page.tsx"] --> WS["Workspace.tsx"]
    WS --> LAND["Landing.tsx"] --> HOME["home/ sections"]
    WS --> CTX["WorkspaceContext.tsx"]
    WS --> DASH["DashboardView.tsx"]
    WS --> PROJ["ProjectWorkspace.tsx"]
    PROJ --> SECTIONS["Request, Analysis, Questions,<br/>Checklist, Brief, Readiness, History"]
    SECTIONS --> CTX
    SECTIONS --> IMP["ImportMessage.tsx"] --> FILES["messageFiles.ts"]
    CTX --> PERSIST["persistence.ts"] --> STORAGE["lib/storage"]
    CTX --> ENGINE["lib/engine"]
    CTX --> API["api.ts"]
    API -- "analyse" --> R1["api/analyse/route.ts"] --> H1["server/analyse.ts"]
    API -- "reply" --> R2["api/reply/route.ts"] --> H2["server/reply.ts"]
    H1 --> GUARD["server/guards.ts"]
    H2 --> GUARD
    H1 --> GROQ["ai/groq.ts"]
    H2 --> GROQ
    GROQ --> PROMPT["ai/prompts.ts"]
    H1 --> ENGINE
    H2 --> PROPOSE["ai/propose.ts and tidy.ts"] --> ENGINE
```

<details>
<summary><b>📁 Open the folder tree</b></summary>

```text
src/
  app/                     page, layout and the two API routes
  features/workspace/      screens and browser state
    Landing.tsx, home/       the home page and its scroll sections
    DashboardView.tsx        clients and project folders
    ProjectWorkspace.tsx     one project and its tabs
    WorkspaceContext.tsx     state and every action the screens can take
    persistence.ts           saved projects, import and export
    ImportMessage.tsx        chat and email import
    messageFiles.ts          reads WhatsApp exports and .eml files
    selectors.ts             what each screen shows, including the brief text
  styles/globals.css       shared styles
  lib/
    contracts/             Zod schemas and types shared by all layers
    engine/                quote check, questions, client replies, history
    ai/                    adapter, Groq client, prompts, reply clean-up
    server/                request checks, rate limit, safe errors
    storage/               localStorage and JSON files
tests/                     Vitest tests and fixtures
```

</details>

## 🎨 Theme

**Home page.** A light page with a loading screen, a mosaic of shapes, a dark scene of client worries, stacking feature cards and a rotating three-step wheel. Fonts: Instrument Sans, with Caveat for handwritten notes. Its styles are in `src/features/workspace/home/`.

**The tool.** A soft sage header, charcoal buttons, a lime marker on the current tab and coloured project folders, with simple geometric shapes on the dashboard. Fonts: Archivo for headings and Reddit Sans for text. Its styles are in `src/features/workspace/briefready.css` and `src/styles/globals.css`. Green marks confirmed points, amber unclear and red missing, always with a written label.

## 🧰 Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router), React 19 |
| Language | TypeScript, strict |
| Styling | Tailwind CSS 4 plus the tokens above |
| Validation | Zod 4 |
| AI | Groq API (`openai/gpt-oss-120b` by default) behind a swappable adapter |
| Storage | Browser localStorage, JSON export and import |
| Tests and checks | Vitest, ESLint, `tsc` |

## 🔒 Privacy

Imported chat and email files are read in your browser; only the text you then submit is sent. Client names and projects stay in your browser.

The message or reply you paste is sent to an external AI provider (Groq). With a reply, the current points and questions are sent too. Remove names and phone numbers first. The app's code does not log request or reply text. localStorage is not encrypted.

## ⚠️ Limits

- Not deployed yet.
- A matching quote only shows that the words exist, not that they were understood correctly. Check the brief before relying on it.
- The AI can miss a point, and the app can miss a follow-up question, such as the deadline for a website.
- Some engine warnings use technical wording.
- There are no end-to-end browser tests.
- The request limit (10 per minute per IP address) is held in memory, so each server instance counts separately.
- The free Groq quota is small, and back-to-back requests can be refused.
- There are no accounts, database or collaboration. Projects stay in one browser unless you save them to a file.
- Import uses files you export yourself. There is no live WhatsApp or Gmail connection.

See also [SUBMISSION.md](SUBMISSION.md), the notes for the hackathon form.

## 🤝 AI assistance

AI tools assisted the build of this project.
