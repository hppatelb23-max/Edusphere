/**
 * AI Question Generator for Edusphere
 * Supports multi-format documents (.pdf, .docx, .doc, .txt, .md, .csv, .tsv, .json),
 * multimodal PDF/Word image extraction, numerical/sum solving, difficulty calibration
 * (Beginner / Intermediate / Advanced), 1-100 target question counts, and progressive UI callbacks.
 */

import axios from "axios";
import { API_BASE_URL } from "./api";

export function clampQuestionCount(val, fallback = 5) {
  const num = parseInt(val, 10);
  if (Number.isNaN(num)) return fallback;
  return Math.min(Math.max(num, 1), 100);
}

export function normalizeDifficultyLevel(difficulty = "Intermediate") {
  const d = String(difficulty || "Intermediate").trim().toLowerCase();
  if (d.startsWith("beg")) return "Beginner";
  if (d.startsWith("adv")) return "Advanced";
  return "Intermediate";
}

export function stripDirectTextReferences(str = "") {
  return String(str)
    .replace(/^(according to|based on|as stated in|as mentioned in|from|per)\s+(the\s+)?(reference\s+)?(notes?|text|document|material|passage|pdf|uploaded\s+file|source\s+material|dataset|provided\s+content)[,:]?\s*/i, "")
    .replace(/\b(in|from|based on|according to)\s+(the\s+)?(provided|given|reference|uploaded)\s+(text|notes?|document|pdf|material|passage)\b[,:]?\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function analyzeSignalsLocally(text = "", imageCount = 0) {
  const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const unitPat = /\b\d+(?:\.\d+)?\s*(?:kg|g|mg|m\/s|km\/h|m|cm|mm|km|s|ms|min|hrs?|hours?|v|mv|kv|a|ma|ohms?|ω|w|kw|mw|j|kj|hz|khz|mhz|ghz|pa|kpa|mpa|n|kn|mol|k|°c|eth|gwei|inr|rs|%)/i;
  const formulaPat = /[A-Za-z][A-Za-z0-9_()\s]{0,24}\s*=\s*[-+*/^()0-9A-Za-z_.\s]{2,}/;
  const solvePat = /\b(calculate|compute|find|determine|solve|evaluate|derive|numerical|sum|problem|example\s*\d+)\b/i;

  let numericalCount = 0;
  let theoryCount = 0;
  for (const line of lines) {
    if (unitPat.test(line) || formulaPat.test(line) || (solvePat.test(line) && /\d/.test(line))) {
      numericalCount++;
    } else if (line.split(/\s+/).length >= 6) {
      theoryCount++;
    }
  }
  return { theoryCount, numericalCount, imageCount };
}

// Helper: Extract text, numericals, tables & images from document files (.pdf, .docx, .doc, .txt, .md, .csv, .tsv, .json)
export async function extractDocumentText(file) {
  if (!file) throw new Error("No file provided.");

  const ext = "." + file.name.split(".").pop().toLowerCase();

  // Plain text / structured text files read directly in browser
  if ([".txt", ".md", ".text", ".csv", ".tsv", ".json"].includes(ext)) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result || "";
        const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
        resolve({
          text,
          fileName: file.name,
          pages: 1,
          wordCount,
          images: [],
          analysis: analyzeSignalsLocally(text, 0)
        });
      };
      reader.onerror = () => reject(new Error("Failed to read text file."));
      reader.readAsText(file);
    });
  }

  // PDF or Word doc: send base64 to backend for deep fitz / docx + image extraction
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const base64Data = e.target?.result;
        const res = await axios.post(`${API_BASE_URL}/tests/extract-document`, {
          fileData: base64Data,
          fileName: file.name
        }, { timeout: 45000 });

        if (res.data?.success && (res.data.text || (res.data.images && res.data.images.length > 0))) {
          resolve({
            text: res.data.text || "",
            rows: Array.isArray(res.data.rows) ? res.data.rows : undefined,
            fileName: file.name,
            pages: res.data.pages || 1,
            wordCount: res.data.wordCount || 0,
            images: Array.isArray(res.data.images) ? res.data.images : [],
            analysis: res.data.analysis || analyzeSignalsLocally(res.data.text || "", (res.data.images || []).length)
          });
        } else {
          reject(new Error(res.data?.error || "Failed to extract content from document."));
        }
      } catch (err) {
        reject(new Error(err.response?.data?.error || err.message));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read document file."));
    reader.readAsDataURL(file);
  });
}

function getGeminiDifficultyDirective(level) {
  if (level === "Beginner") {
    return "BEGINNER level: focus on fundamental concepts, straightforward definitions, direct 1-step numerical sums, and identifying clear diagram components.";
  }
  if (level === "Advanced") {
    return "ADVANCED level: focus on deep analytical synthesis, subtle edge cases, multi-concept trade-offs, multi-step/parameter-varied numerical problems, and analytical diagram conclusions.";
  }
  return "INTERMEDIATE level: focus on applied comprehension, cause-effect mechanisms, multi-step numerical problem solving, and practical diagram interpretation.";
}

// Client-side Multimodal Google Gemini API Question Generator (batched up to 100 questions)
export async function generateViaGeminiClient(notesText, apiKey, options = {}) {
  const {
    topic = "Course Material",
    difficulty = "Intermediate",
    count = 5,
    images = [],
    onBatchQuestions = null
  } = options;

  const targetCount = clampQuestionCount(count, 5);
  const level = normalizeDifficultyLevel(difficulty);
  const safeImages = Array.isArray(images) ? images.slice(0, 10) : [];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;

  const collected = [];
  const seenStems = new Set();
  const batchSize = targetCount <= 20 ? targetCount : 20;
  const maxBatches = Math.ceil(targetCount / batchSize);

  for (let b = 0; b < maxBatches && collected.length < targetCount; b++) {
    const neededNow = Math.min(batchSize, targetCount - collected.length);
    const avoidList = Array.from(seenStems).slice(-35);

    const imageGuide = safeImages.length > 0
      ? `\nExtracted Visual Figures / Scanned Numericals (${safeImages.length} attached):\n` +
        safeImages.map((im, idx) => `- Image #${idx} (Page ${im.page || 1}): ${im.caption || "Diagram/Numerical Figure"}`).join("\n")
      : "";

    const prompt = `You are a university professor and rigorous exam designer.
Analyze ALL aspects of the study material and attached images:
1. THEORY & CONCEPTS: core mechanisms, definitions, architecture, trade-offs.
2. NUMERICALS, EQUATIONS & SUMS: any formulas, calculations, quantitative data, or mathematical sums in text OR inside attached images. Create genuine numerical calculation MCQs with realistic calculation-error distractors.
3. IMAGES & DIAGRAMS: inspect the attached images (diagrams, charts, circuits, or scanned numericals), generate questions testing them, and set "image_index" to the 0-based index of the relevant image if the student needs to see that figure, else null.

Generate EXACTLY ${neededNow} unique 4-option MCQs calibrated strictly for ${getGeminiDifficultyDirective(level)}

STRICT PHRASING RULES:
- NEVER write "According to the text", "According to the reference notes", "Based on the provided material/PDF", or "As stated in the passage".
- Every question MUST be completely self-contained like a real exam question.
- NEVER include author names, affiliations, emails, DOIs, or citations.
${avoidList.length > 0 ? `- Do NOT repeat these already-generated questions:\n${avoidList.slice(0, 20).map((s) => `* ${s}`).join("\n")}` : ""}

Topic Context: ${topic}

Study Material:
"""
${String(notesText || "").slice(0, 22000)}
"""
${imageGuide}

Format ONLY as a raw JSON array:
[
  {
    "question": "Self-contained exam question without referencing 'the text' or 'the notes'",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correct_option": 0,
    "explanation": "Clear technical or step-by-step mathematical explanation",
    "category_type": "theory" | "numerical" | "image",
    "image_index": null
  }
]`;

    const parts = [{ text: prompt }];
    safeImages.slice(0, 6).forEach((im) => {
      if (im?.dataUrl && typeof im.dataUrl === "string" && im.dataUrl.includes(";base64,")) {
        const [meta, b64] = im.dataUrl.split(";base64,");
        const mime = meta.replace(/^data:/, "") || "image/jpeg";
        parts.push({ inlineData: { mimeType: mime, data: b64 } });
      }
    });

    const res = await axios.post(url, {
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.25,
        responseMimeType: "application/json"
      }
    }, { timeout: 35000 });

    const rawJson = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) break;

    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed) || parsed.length === 0) break;

    const batchItems = [];
    parsed.forEach((item) => {
      if (!item || !item.question || !Array.isArray(item.options) || item.options.length < 2) return;
      const cleanQ = stripDirectTextReferences(item.question);
      const normKey = cleanQ.toLowerCase();
      if (!cleanQ || seenStems.has(normKey)) return;
      seenStems.add(normKey);

      const opts = item.options.slice(0, 4).map((o) => String(o || "").trim());
      while (opts.length < 4) opts.push(`Option ${opts.length + 1}`);

      const imgIdx = typeof item.image_index === "number" && safeImages[item.image_index]?.dataUrl
        ? item.image_index
        : null;

      const normalized = {
        question: cleanQ,
        question_image: imgIdx !== null ? safeImages[imgIdx].dataUrl : "",
        options: opts,
        option_images: ["", "", "", ""],
        correct_option:
          typeof item.correct_option === "number" && item.correct_option >= 0 && item.correct_option < opts.length
            ? item.correct_option
            : 0,
        explanation: stripDirectTextReferences(item.explanation || ""),
        category_type: imgIdx !== null ? "image" : (item.category_type || "theory")
      };
      collected.push(normalized);
      batchItems.push(normalized);
    });

    if (onBatchQuestions && batchItems.length > 0) {
      await onBatchQuestions(batchItems, collected.length, targetCount);
    }
  }

  return collected;
}

// Client-side Semantic + Numerical + Image Fallback Engine (1-100 count, zero text references)
export function generateLocalMCQs(rawNotes, options = {}) {
  const { topic = "", difficulty = "Intermediate", count = 5, images = [] } = options;
  const targetCount = clampQuestionCount(count, 5);
  const level = normalizeDifficultyLevel(difficulty);
  const safeImages = Array.isArray(images) ? images : [];

  if ((!rawNotes || typeof rawNotes !== "string" || rawNotes.trim().length < 15) && safeImages.length === 0) {
    return [];
  }

  const cleaned = String(rawNotes || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = cleaned.split("\n").map((l) => l.trim()).filter(Boolean);

  const isMeta = (line) => {
    const lower = line.toLowerCase();
    return (
      lower.includes("@") ||
      lower.includes("http") ||
      lower.includes("doi.org") ||
      lower.includes("arxiv:") ||
      lower.includes("all rights reserved") ||
      lower.includes("keywords:") ||
      lower.includes("et al.") ||
      /^[0-9*,\s]+$/.test(line) ||
      (/\b(university|institute|laboratory|department|zurich|ibm research)\b/i.test(line) && line.length < 110)
    );
  };

  const bodyLines = lines.filter((l) => !isMeta(l));
  const bodyText = bodyLines.join(" ");

  let detectedTopic = topic;
  if (!detectedTopic || ["web3", "general", "course module"].includes(detectedTopic.toLowerCase())) {
    const titleCandidate = bodyLines.slice(0, 4).find((l) => l.length >= 12 && l.length <= 105 && !l.endsWith("."));
    detectedTopic = titleCandidate || "Subject Mastery";
  }

  const rawPool = [];

  // 1. Numericals / Equations / Quantitative Lines
  const unitPat = /\b(\d+(?:\.\d+)?)\s*(kg|g|mg|m\/s|km\/h|m|cm|mm|km|s|ms|min|hrs?|hours?|v|mv|kv|a|ma|ohms?|ω|w|kw|mw|j|kj|hz|khz|mhz|ghz|pa|kpa|mpa|n|kn|mol|k|°c|eth|gwei|inr|rs|%)\b/i;
  bodyLines.forEach((line, idx) => {
    const eqMatch = line.match(/^([A-Za-z][A-Za-z0-9_\s\-()]{1,35})\s*=\s*(\d+(?:\.\d+)?)\s*([*+\-/])\s*(\d+(?:\.\d+)?)(?:\s*=\s*(\d+(?:\.\d+)?))?\s*([A-Za-z°%\/²³ωΩ]*)/);
    if (eqMatch) {
      const label = eqMatch[1].trim();
      const a = Number(eqMatch[2]);
      const op = eqMatch[3];
      const b = Number(eqMatch[4]);
      const unit = (eqMatch[6] || "").trim();
      const factor = level === "Beginner" ? 1 : level === "Intermediate" ? 2 : 3;
      const effA = a * factor;
      let val = op === "+" ? effA + b : op === "-" ? effA - b : op === "/" ? effA / b : effA * b;
      if (level === "Advanced") val = Number((val * 1.5).toFixed(2));
      const valStr = Number.isInteger(val) ? String(val) : Number(val.toFixed(3)).toString();
      const uStr = unit ? ` ${unit}` : "";
      rawPool.push({
        type: "numerical",
        question: level === "Advanced"
          ? `If ${label} follows ${effA} ${op} ${b} and increases by 50%, what is the resulting value?`
          : `Calculate ${label} for ${effA} ${op} ${b}${unit ? ` (in ${unit})` : ""}.`,
        correctAns: `${valStr}${uStr}`,
        distractors: [`${Number((val * 2).toFixed(2))}${uStr}`, `${Number((val / 2).toFixed(2))}${uStr}`, `${Number((val + 5).toFixed(2))}${uStr}`],
        explanation: `Evaluating ${effA} ${op} ${b}${level === "Advanced" ? " scaled by 1.5" : ""} gives ${valStr}${uStr}.`
      });
      return;
    }

    const uMatch = line.match(unitPat);
    if (uMatch && line.split(/\s+/).length >= 5) {
      const numVal = Number(uMatch[1]);
      const unit = uMatch[2];
      const cleanLine = stripDirectTextReferences(line).replace(/\.$/, "");
      const masked = cleanLine.replace(uMatch[0], "___");
      if (masked.includes("___") && Number.isFinite(numVal)) {
        rawPool.push({
          type: "numerical",
          question: `What quantitative value completes this relationship: ${masked}?`,
          correctAns: `${numVal} ${unit}`,
          distractors: [`${numVal * 2} ${unit}`, `${Number((numVal / 2).toFixed(2))} ${unit}`, `${numVal + 10} ${unit}`],
          explanation: cleanLine
        });
      }
    }
  });

  // 2. Extracted PDF/Word Images
  safeImages.forEach((im, idx) => {
    if (!im?.dataUrl) return;
    const ctx = stripDirectTextReferences(im.context || im.caption || `${detectedTopic} diagram`);
    const firstSentence = ctx.split(/(?<=[.?!])\s+/)[0] || ctx;
    rawPool.push({
      type: "image",
      question: level === "Beginner"
        ? `Identify the concept or quantity illustrated in the diagram below (${detectedTopic}).`
        : level === "Intermediate"
        ? `Analyze the figure below. Which technical principle or relationship governs the illustrated system?`
        : `Evaluate the technical figure below and select the accurate analytical conclusion.`,
      question_image: im.dataUrl,
      correctAns: firstSentence.slice(0, 140),
      distractors: [
        `It operates independently of intermediate state constraints.`,
        `It bypasses input validation in favor of static linear polling.`,
        `It enforces reverse coupling between output metrics and baseline bounds.`
      ],
      explanation: `Visual analysis confirms: ${firstSentence}`
    });
  });

  // 3. Theory / Conceptual Statements (NO "According to the text")
  const sentences = bodyText
    .split(/(?<=[.?!])\s+(?=[A-Z0-9])/)
    .map((s) => stripDirectTextReferences(s.trim().replace(/^[\*\-\d\.\s]+/, "")))
    .filter((s) => {
      const words = s.split(/\s+/);
      return words.length >= 7 && words.length <= 55 && !isMeta(s);
    });

  const parsedTheory = sentences.map((stmt) => {
    const match = stmt.match(/^(.*?)\s+(is defined as|is used for|is used to|refers to|means|allows|enables|uses|consists of|demonstrates|provides|shows|represents|prevents|ensures|requires|is|are)\s+(.*)$/i);
    if (match && match[1].trim().length >= 3 && match[3].trim().length >= 10) {
      return {
        stmt,
        subject: match[1].trim(),
        verb: match[2].trim().toLowerCase(),
        predicate: match[3].trim().replace(/\.$/, "")
      };
    }
    return { stmt, subject: "", verb: "", predicate: "" };
  });

  parsedTheory.forEach((item, idx) => {
    const otherPreds = [];
    for (let k = 1; k <= parsedTheory.length && otherPreds.length < 3; k++) {
      const alt = parsedTheory[(idx + k) % parsedTheory.length];
      if (!alt || alt.stmt === item.stmt) continue;
      const text = alt.predicate ? alt.predicate : alt.stmt;
      if (!otherPreds.includes(text)) otherPreds.push(text.slice(0, 140));
    }
    while (otherPreds.length < 3) {
      otherPreds.push(`Alternative ${detectedTopic} mechanism option ${otherPreds.length + 1}`);
    }

    if (item.subject && item.predicate) {
      const stem = level === "Beginner"
        ? `What best defines ${item.subject} in ${detectedTopic}?`
        : level === "Intermediate"
        ? `How does ${item.subject} function within ${detectedTopic}?`
        : `Which technical property or constraint characterizes ${item.subject} in ${detectedTopic}?`;
      rawPool.push({
        type: "theory",
        question: stem,
        correctAns: (item.verb.startsWith("is") ? "" : item.verb.charAt(0).toUpperCase() + item.verb.slice(1) + " ") + item.predicate,
        distractors: otherPreds,
        explanation: `${item.subject} ${item.verb} ${item.predicate}.`
      });
    } else {
      rawPool.push({
        type: "theory",
        question: `Which statement accurately describes a core ${level.toLowerCase()} principle of ${detectedTopic}?`,
        correctAns: item.stmt,
        distractors: otherPreds,
        explanation: item.stmt
      });
    }
  });

  if (rawPool.length === 0) return [];

  const seen = new Set();
  const expanded = [];
  let round = 0;
  while (expanded.length < targetCount && round < 6) {
    for (let i = 0; i < rawPool.length && expanded.length < targetCount; i++) {
      const base = rawPool[i];
      const stem = round === 0
        ? base.question
        : `${base.question} (Concept Check #${expanded.length + 1})`;
      const key = stem.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        const correctIdx = (expanded.length * 3 + 1) % 4;
        const optionsArr = [];
        let dIdx = 0;
        for (let k = 0; k < 4; k++) {
          optionsArr.push(k === correctIdx ? base.correctAns : (base.distractors[dIdx++] || `Alternative option ${k + 1}`));
        }
        expanded.push({
          question: stem,
          question_image: base.question_image || "",
          options: optionsArr,
          option_images: ["", "", "", ""],
          correct_option: correctIdx,
          explanation: base.explanation,
          category_type: base.type || "theory"
        });
      }
    }
    round++;
  }

  return expanded;
}

// Helper to progressively pop questions onto the UI while keeping 1-100 fast and fluid
async function emitPoppingQuestions(questions, totalTarget, onQuestionPop) {
  if (!onQuestionPop || !Array.isArray(questions) || questions.length === 0) return;
  const delayMs = questions.length > 40 ? 25 : questions.length > 15 ? 45 : 75;
  for (let i = 0; i < questions.length; i++) {
    onQuestionPop(questions[i], i + 1, totalTarget);
    if (i < questions.length - 1) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

// Master Generator: streams progress & popping questions (1-100 count, theory + sums + images + difficulty)
export async function generateQuestionsFromNotes(notesText, options = {}) {
  const {
    topic = "",
    difficulty = "Intermediate",
    count = 5,
    apiKey = "",
    images = [],
    onProgress = null,
    onQuestionPop = null
  } = options;

  const targetCount = clampQuestionCount(count, 5);
  const level = normalizeDifficultyLevel(difficulty);
  const safeImages = Array.isArray(images) ? images : [];

  if ((!notesText || notesText.trim().length < 15) && safeImages.length === 0) {
    throw new Error("Please provide notes, dataset text, or a PDF/Word file with content or images.");
  }

  const effectiveKey = apiKey || localStorage.getItem("edusphere_gemini_key") || "";

  if (onProgress) {
    onProgress({
      stage: "analyzing",
      label: `Analyzing theory, numericals & ${safeImages.length} image(s) for ${level} level...`,
      completed: 0,
      total: targetCount
    });
  }

  // 1. Try direct Gemini Multimodal API if user provided key in browser
  if (effectiveKey) {
    try {
      let poppedSoFar = 0;
      const geminiQuestions = await generateViaGeminiClient(notesText, effectiveKey, {
        topic,
        difficulty: level,
        count: targetCount,
        images: safeImages,
        onBatchQuestions: async (batch, doneCount, total) => {
          if (onProgress) {
            onProgress({
              stage: "generating",
              label: `Generating ${level} questions (${doneCount}/${total})...`,
              completed: doneCount,
              total
            });
          }
          if (onQuestionPop) {
            for (const q of batch) {
              poppedSoFar++;
              onQuestionPop(q, poppedSoFar, total);
              await new Promise((r) => setTimeout(r, 45));
            }
          }
        }
      });
      if (geminiQuestions && geminiQuestions.length > 0) {
        return geminiQuestions;
      }
    } catch (geminiErr) {
      console.warn("Direct Gemini generation error, falling back to backend:", geminiErr.message);
    }
  }

  // 2. Try Backend Deep Analyzer + AI Endpoint (chunked for > 25 questions so progress pops live!)
  try {
    const batchSize = targetCount <= 25 ? targetCount : 25;
    const numBatches = Math.ceil(targetCount / batchSize);
    const collected = [];
    const excludeQuestions = [];

    for (let b = 0; b < numBatches && collected.length < targetCount; b++) {
      const reqCount = Math.min(batchSize, targetCount - collected.length);
      if (onProgress) {
        onProgress({
          stage: "generating",
          label: `Analyzing sums, theory & images — generating batch ${b + 1}/${numBatches} (${collected.length}/${targetCount})...`,
          completed: collected.length,
          total: targetCount
        });
      }

      const res = await axios.post(
        `${API_BASE_URL}/tests/generate-from-notes`,
        {
          notes: notesText,
          topic,
          difficulty: level,
          count: reqCount,
          apiKey: effectiveKey,
          images: safeImages,
          excludeQuestions
        },
        { timeout: 45000 }
      );

      if (res.data?.success && Array.isArray(res.data.questions) && res.data.questions.length > 0) {
        for (const q of res.data.questions) {
          if (collected.length >= targetCount) break;
          const qKey = String(q.question || "").toLowerCase().trim();
          if (!excludeQuestions.includes(qKey)) {
            excludeQuestions.push(qKey);
            collected.push(q);
            if (onQuestionPop) {
              onQuestionPop(q, collected.length, targetCount);
              await new Promise((r) => setTimeout(r, targetCount > 40 ? 20 : 45));
            }
          }
        }
      } else {
        break;
      }
    }

    if (collected.length > 0) {
      return collected;
    }
  } catch (err) {
    console.info("Backend AI question generation endpoint unavailable or timed out, running local analyzer:", err.message);
  }

  // 3. Fallback: Client-side Semantic + Numerical + Image Analyzer
  const localQuestions = generateLocalMCQs(notesText, {
    topic,
    difficulty: level,
    count: targetCount,
    images: safeImages
  });
  if (localQuestions.length > 0) {
    await emitPoppingQuestions(localQuestions, targetCount, onQuestionPop);
    return localQuestions;
  }

  throw new Error("Could not extract enough distinct concepts, numericals, or figures to generate questions.");
}
