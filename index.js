// index.js — parse QID -> chosenOptionID and return JSON
const express = require("express");
const puppeteer = require("puppeteer");

const app = express();
const PORT = process.env.PORT || 3000;

async function parsePageAndReturnMap(url) {
  const browser = await puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox","--disable-dev-shm-usage"]
  });

  const page = await browser.newPage();
  await page.setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
  await page.setViewport({ width: 1366, height: 768 });
  await page.setExtraHTTPHeaders({ "accept-language": "en-US,en;q=0.9" });

  // reduce detection of headless
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    Object.defineProperty(navigator, 'plugins', { get: () => [1,2,3] });
    Object.defineProperty(navigator, 'languages', { get: () => ['en-US','en'] });
  });

  try {
    await page.goto(url, { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForTimeout(500); // give JS a small moment

    // Evaluate in page: collect blocks of text and extract patterns
    const parsed = await page.evaluate(() => {
      // helper regex patterns (try to be flexible)
      const qidRe = /Question\s*ID\s*[:\u2013-]?\s*([A-Za-z0-9\-_]+)/i;
      const optIdRe = /Option\s*(\d+)\s*ID\s*[:\u2013-]?\s*([A-Za-z0-9\-_]+)/ig;
      const chosenRe = /Chosen\s*Option\s*[:\u2013-]?\s*([0-9]+)/i;

      // gather candidate elements likely holding question info
      const candidates = Array.from(document.querySelectorAll('body, div, section, td, li, aside, article'));
      const out = {};

      for (const el of candidates) {
        const text = (el.innerText || "").trim();
        if (!text) continue;

        // quick filter: must contain "Question ID" or "Chosen Option" or "Option 1 ID" etc.
        if (!/Question\s*ID|Chosen\s*Option|Option\s*\d+\s*ID/i.test(text)) continue;

        // find QID
        const qidM = qidRe.exec(text);
        if (!qidM) continue;
        const qid = qidM[1].trim();

        // find all option ids in this block
        const optMap = {};
        let m;
        while ((m = optIdRe.exec(text)) !== null) {
          optMap[m[1]] = m[2].trim(); // opt number -> optionID
        }

        // find chosen option number
        const chosenM = chosenRe.exec(text);
        let chosenNum = chosenM ? chosenM[1].trim() : null;

        // resolve chosen option ID
        let chosenID = null;
        if (chosenNum && optMap[chosenNum]) chosenID = optMap[chosenNum];
        else if (chosenNum && Object.keys(optMap).length === 1) {
          // fallback: if only one option id present, use it
          chosenID = Object.values(optMap)[0];
        } else {
          // try to find an explicit "Option X ID : 441..." near chosen text — fallback:
          const lines = text.split(/\r?\n/);
          for (const line of lines) {
            if (/Chosen\s*Option/i.test(line)) {
              // try to see if line contains actual option id
              const idMatch = /([0-9]{6,})/.exec(line);
              if (idMatch) chosenID = idMatch[1];
            }
          }
        }

        // if we found a chosenID, store it
        if (chosenID) out[qid] = chosenID;
        else out[qid] = null; // mark present but not resolved
      }

      return out;
    });

    await browser.close();
    return parsed;

  } catch (err) {
    try { await browser.close(); } catch (e) {}
    throw err;
  }
}

app.get("/parse", async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ ok:false, error:"missing url" });
  try {
    const parsed = await parsePageAndReturnMap(url);
    return res.json({ ok:true, parsed });
  } catch (err) {
    return res.status(500).json({ ok:false, error: String(err) });
  }
});

app.listen(PORT, () => console.log("listening", PORT));
