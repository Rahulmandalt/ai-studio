import { useState } from "react";

const KEY = import.meta.env.VITE_GEMINI_KEY;
// Fastest models first; the next one is tried if a model is busy
const MODELS = ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-2.5-flash-lite", "gemini-2.5-flash"];
const START = 20;
const COST = { text: 1, image: 3 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default function App() {
  const [mode, setMode] = useState("text");
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [image, setImage] = useState("");
  const [history, setHistory] = useState([]);
  const [credits, setCredits] = useState(() => {
    try {
      const v = localStorage.getItem("credits");
      return v === null ? START : Number(v);
    } catch { return START; }
  });
  const saveCredits = (v) => {
    setCredits(v);
    try { localStorage.setItem("credits", String(v)); } catch {}
  };
  const spend = (n) => saveCredits(Math.max(0, credits - n));

  // Streams the answer, so words appear as soon as the AI writes them
  const generateText = async () => {
    if (!KEY) throw new Error("Add VITE_GEMINI_KEY to your .env file, then restart `npm run dev`.");
    let lastErr = "Text generation failed.";
    setText("");
    for (const model of MODELS) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
          }
        );
        if (!res.ok) {
          let d = await res.json().catch(() => ({}));
          if (Array.isArray(d)) d = d[0] || {};
          lastErr = d?.error?.message || `Error ${res.status}`;
          if (![404, 429, 503].includes(res.status)) throw new Error(lastErr);
          if (res.status === 404) break; // model not available, try the next one
          await sleep(1500);
          continue;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let out = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop();
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            try {
              const j = JSON.parse(line.slice(5).trim());
              const t = j.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
              if (t) { out += t; setText(out); }
            } catch {}
          }
        }
        if (!out) throw new Error("The AI returned an empty reply. Try changing your prompt.");
        spend(COST.text);
        setHistory((h) => [{ type: "text", prompt, out }, ...h].slice(0, 8));
        return;
      }
    }
    throw new Error(lastErr);
  };

  const loadImage = (url) =>
    new Promise((resolve, reject) => {
      const img = new Image();
      const t = setTimeout(() => reject(new Error("timeout")), 45000);
      img.onload = () => { clearTimeout(t); resolve(); };
      img.onerror = () => { clearTimeout(t); reject(new Error("load")); };
      img.src = url;
    });

  const generateImage = async () => {
    // The free image service allows about 1 request every 15 seconds, so we retry
    for (let attempt = 1; attempt <= 3; attempt++) {
      const seed = Math.floor(Math.random() * 1e6);
      const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=768&height=768&model=flux&nologo=true&seed=${seed}`;
      try {
        setStatus(attempt === 1 ? "" : `Retrying (${attempt}/3)...`);
        await loadImage(url);
        setImage(url);
        spend(COST.image);
        setHistory((h) => [{ type: "image", prompt, out: url }, ...h].slice(0, 8));
        return;
      } catch {
        if (attempt < 3) await sleep(15000);
      }
    }
    throw new Error("Image could not be created. The free service is busy, wait 15-20 seconds and try again.");
  };

  const run = async () => {
    if (!prompt.trim() || loading) return;
    if (credits < COST[mode]) {
      setError(`Not enough credits. ${mode === "text" ? "Text" : "Image"} needs ${COST[mode]} credit(s).`);
      return;
    }
    setLoading(true);
    setError("");
    try {
      mode === "text" ? await generateText() : await generateImage();
    } catch (e) {
      setError(e.message);
    } finally {
      setStatus("");
      setLoading(false);
    }
  };

  return (
    <div className="app">
      <aside className="side">
        <h1>Genverse AI </h1>
        <p className="sub">Write a prompt and let AI create it.</p>
        <div className="credits">
          <div className="bar"><i style={{ width: `${(credits / START) * 100}%` }} /></div>
          <span>{credits} / {START} credits</span>
          <button className="ghost mini" onClick={() => saveCredits(START)}>Refill</button>
        </div>
        <p className="rate">Text = {COST.text} credit, Image = {COST.image} credits</p>
        <div className="tabs">
          <button className={mode === "text" ? "on" : ""} onClick={() => setMode("text")}>Text</button>
          <button className={mode === "image" ? "on" : ""} onClick={() => setMode("image")}>Image</button>
        </div>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && run()}
          placeholder={mode === "text" ? "e.g. Write a 3-line intro for my portfolio" : "e.g. a neon cat coding on a laptop"}
        />
        <button className="go" onClick={run} disabled={loading || !prompt.trim() || credits < COST[mode]}>
          {loading ? "Generating..." : `Generate ${mode === "text" ? "text" : "image"} (${COST[mode]} credit)`}
        </button>
        {error && <p className="err">{error}</p>}
        <h2>Recent</h2>
        <ul className="hist">
          {history.length === 0 && <li className="muted">Nothing generated yet.</li>}
          {history.map((h, i) => (
            <li key={i} onClick={() => { setPrompt(h.prompt); setMode(h.type); h.type === "text" ? setText(h.out) : setImage(h.out); }}>
              <span className={`dot ${h.type}`} />{h.prompt}
            </li>
          ))}
        </ul>
      </aside>

      <main className="stage">
        {loading && !(mode === "text" && text) && <div className="loader"><i /><i /><i /></div>}
        {loading && status && <p className="empty">{status}</p>}
        {mode === "text" && (text ? (
          <article className="paper">
            <pre>{text}</pre>
            {!loading && <button className="ghost" onClick={() => navigator.clipboard.writeText(text)}>Copy</button>}
          </article>
        ) : !loading && <Empty msg="Write a prompt and the answer will appear here." />)}
        {mode === "image" && !loading && (image ? (
          <figure className="frame">
            <img src={image} alt={prompt} />
            <a className="ghost" href={image} target="_blank" rel="noreferrer" download>Open / Download</a>
          </figure>
        ) : <Empty msg="Describe an image and it will appear here." />)}
      </main>
    </div>
  );
}

const Empty = ({ msg }) => <div className="empty">{msg}</div>;
