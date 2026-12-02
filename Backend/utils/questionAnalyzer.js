/**
 * Deep Content Analyzer & Level-Calibrated MCQ Generator
 * Handles Theory, Numericals/Sums (with safe math solver & parameter variation),
 * and PDF/Word Images/Diagrams without producing direct references to "the text/notes".
 */

// Safe recursive-descent arithmetic evaluator (supports +, -, *, /, ^, parentheses)
function evaluateMathExpr(expr) {
  if (!expr || typeof expr !== "string") return null;
  const cleaned = expr.replace(/\s+/g, "").replace(/×/g, "*").replace(/÷/g, "/").replace(/\*\*/g, "^");
  if (!/^[0-9.+\-*/^()]+$/.test(cleaned)) return null;

  let pos = 0;
  const peek = () => cleaned[pos];
  const consume = () => cleaned[pos++];

  function parseNumber() {
    let sign = 1;
    if (peek() === "-") {
      sign = -1;
      consume();
    } else if (peek() === "+") {
      consume();
    }
    if (peek() === "(") {
      consume();
      const val = parseExpr();
      if (peek() === ")") consume();
      return val === null ? null : sign * val;
    }
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos])) pos++;
    if (start === pos) return null;
    const num = Number(cleaned.slice(start, pos));
    return Number.isFinite(num) ? sign * num : null;
  }

  function parsePower() {
    let base = parseNumber();
    if (base === null) return null;
    while (peek() === "^") {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseTerm() {
    let left = parsePower();
    if (left === null) return null;
    while (peek() === "*" || peek() === "/") {
      const op = consume();
      const right = parsePower();
      if (right === null) return null;
      if (op === "/") {
        if (right === 0) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseExpr() {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  const result = parseExpr();
  if (result === null || pos !== cleaned.length || !Number.isFinite(result)) return null;
  return result;
}

function formatNum(val) {
  if (!Number.isFinite(val)) return String(val);
  if (Math.abs(val - Math.round(val)) < 1e-6) return String(Math.round(val));
  return Number(val.toFixed(4)).toString();
}

function normalizeDifficulty(difficulty = "Intermediate") {
  const d = String(difficulty || "Intermediate").trim().toLowerCase();
  if (d.startsWith("beg")) return "Beginner";
  if (d.startsWith("adv")) return "Advanced";
  return "Intermediate";
}

function isMetadataLine(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (
    lower.includes("@") ||
    lower.includes("http://") ||
    lower.includes("https://") ||
    lower.includes("doi.org") ||
    lower.includes("arxiv:") ||
    lower.includes("all rights reserved") ||
    lower.includes("copyright") ||
    lower.includes("received:") ||
    lower.includes("accepted:") ||
    lower.includes("published:") ||
    lower.includes("keywords:") ||
    lower.includes("et al.") ||
    /^(references|bibliography|acknowledgements?)$/i.test(trimmed) ||
    /^\[\d+\]\s+/.test(trimmed) ||
    /^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(trimmed) ||
    /^[0-9*,\s\-_=]+$/.test(trimmed)
  ) {
    return true;
  }
  if (/([A-Z][a-z]+\s+[A-Z][a-z]+\s*[0-9*,\s]+){2,}/.test(trimmed) && trimmed.length < 110) {
    return true;
  }
  if (/\b(university|institute|laboratory|department|zurich|ibm research)\b/i.test(trimmed) && trimmed.length < 120) {
    return true;
  }
  return false;
}

// Strip unwanted self-referential phrases ("According to the notes...", "In the provided PDF...")
function stripDirectTextReferences(str = "") {
  return String(str)
    .replace(/^(according to|based on|as stated in|as mentioned in|from|per)\s+(the\s+)?(reference\s+)?(notes?|text|document|material|passage|pdf|uploaded\s+file|source\s+material|dataset|provided\s+content)[,:]?\s*/i, "")
    .replace(/\b(in|from|based on|according to)\s+(the\s+)?(provided|given|reference|uploaded)\s+(text|notes?|document|pdf|material|passage)\b[,:]?\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function buildNumericDistractors(correctVal, unit = "", scaleVariant = 0) {
  const candidates = [];
  const abs = Math.abs(correctVal);
  const bumps =
    abs === 0
      ? [1, 2, 4, 5]
      : abs < 1
      ? [correctVal * 2, correctVal * 0.5, correctVal + 0.1, correctVal * 1.5, correctVal + 0.25]
      : [
          correctVal * 2,
          correctVal / 2,
          correctVal + Math.max(1, Math.round(abs * 0.25)),
          Math.max(0, correctVal - Math.max(1, Math.round(abs * 0.2))),
          correctVal * 1.5,
          correctVal + 10
        ];

  const correctStr = formatNum(correctVal);
  for (const cand of bumps) {
    const cStr = formatNum(cand);
    if (cStr !== correctStr && !candidates.includes(cStr)) {
      candidates.push(cStr);
    }
    if (candidates.length >= 3) break;
  }
  let extra = 1;
  while (candidates.length < 3) {
    const fallback = formatNum(correctVal + extra * (scaleVariant + 3));
    if (fallback !== correctStr && !candidates.includes(fallback)) {
      candidates.push(fallback);
    }
    extra++;
  }
  const suffix = unit ? ` ${unit}` : "";
  return {
    correctOption: `${correctStr}${suffix}`,
    distractors: candidates.slice(0, 3).map((c) => `${c}${suffix}`)
  };
}

// Extract equations, solved/unsolved sums, and quantitative facts from document lines
function extractNumericalProblems(lines, difficulty) {
  const numericals = [];
  const level = normalizeDifficulty(difficulty);

  const unitRegex = /(kg|g|mg|m\/s\^?2?|km\/h|m|cm|mm|km|s|ms|min|hrs?|hours?|v|mv|kv|a|ma|ohms?|ω|w|kw|mw|j|kj|hz|khz|mhz|ghz|pa|kpa|mpa|n|kn|mol|k|°c|eth|gwei|inr|rs|%)/i;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (!line || line.length < 6) continue;

    // Pattern 1: Explicit assignment & calculation chain e.g. "V = I * R = 5 * 4 = 20 V" or "Gas Fee = 21000 * 25 = 525000 gwei"
    const chainMatch = line.match(/^([A-Za-z][A-Za-z0-9_\s\-()]{1,40})\s*=\s*([0-9.+\-*/^()\s×÷]+?)(?:\s*=\s*([0-9.]+)\s*([A-Za-z°%\/²³ωΩ]+)?)?$/i);
    if (chainMatch) {
      const label = chainMatch[1].trim();
      const expr = chainMatch[2].trim();
      const evaluated = evaluateMathExpr(expr);
      if (evaluated !== null && /[+\-*/^]/.test(expr)) {
        const unit = (chainMatch[4] || (line.match(unitRegex)?.[1] || "")).trim();
        // Level calibration: Beginner keeps direct expression; Intermediate scales a constant; Advanced adds percentage/factor shift
        let targetExpr = expr;
        let targetVal = evaluated;
        let stem = "";
        let expText = "";

        if (level === "Beginner") {
          stem = `Calculate ${label} given the expression ${expr}${unit ? ` (in ${unit})` : ""}.`;
          expText = `Evaluating ${label} = ${expr} gives ${formatNum(evaluated)}${unit ? ` ${unit}` : ""}.`;
        } else if (level === "Intermediate") {
          const factor = 2;
          const nums = expr.match(/\d+(?:\.\d+)?/g);
          if (nums && nums.length >= 1) {
            const firstNum = Number(nums[0]);
            const scaledFirst = formatNum(firstNum * factor);
            targetExpr = expr.replace(nums[0], scaledFirst);
            const recomputed = evaluateMathExpr(targetExpr);
            if (recomputed !== null) targetVal = recomputed;
          }
          stem = `Compute ${label} when evaluated using ${targetExpr}${unit ? ` (unit: ${unit})` : ""}.`;
          expText = `Substituting the given values into ${label} = ${targetExpr} yields ${formatNum(targetVal)}${unit ? ` ${unit}` : ""}.`;
        } else {
          // Advanced: combined scaling or percentage adjustment
          const scale = 1.5;
          targetVal = evaluated * scale;
          stem = `If the initial computed value of ${label} (${expr}) increases by 50%, what is the resulting ${label}?`;
          expText = `Base ${label} = ${expr} = ${formatNum(evaluated)}${unit ? ` ${unit}` : ""}. After a 50% increase, ${formatNum(evaluated)} × 1.5 = ${formatNum(targetVal)}${unit ? ` ${unit}` : ""}.`;
        }

        const { correctOption, distractors } = buildNumericDistractors(targetVal, unit, idx);
        numericals.push({
          type: "numerical",
          question: stem,
          correctAns: correctOption,
          distractors,
          explanation: expText
        });
        continue;
      }
    }

    // Pattern 2: Word-problem or technical statement with quantitative measurement + formula/calculation context
    // e.g. "EVM Storage consumes 2100 to 20000 gas" or "A 5 kg mass accelerates at 4 m/s^2 requiring 20 N force"
    const hasComputeCue = /\b(calculate|compute|find|determine|solve|equals?|consumes?|costs?|velocity|force|energy|voltage|current|resistance|power|interest|profit|rate|speed|distance|time|efficiency|gas|fee|area|volume|mass|acceleration|frequency|wavelength|momentum|work|pressure)\b/i.test(line);
    const numbers = line.match(/\b\d+(?:\.\d+)?\b/g);
    const unitHit = line.match(unitRegex);

    if (hasComputeCue && numbers && numbers.length >= 1 && line.length >= 20 && line.length <= 240) {
      // Check for embedded "X = num unit" or "num1 ... num2 ... num3"
      const rhsNumMatch = line.match(/=\s*(\d+(?:\.\d+)?)\s*([A-Za-z°%\/²³ωΩ]+)?/);
      const primaryNum = rhsNumMatch ? Number(rhsNumMatch[1]) : Number(numbers[numbers.length - 1]);
      const detectedUnit = (rhsNumMatch?.[2] || unitHit?.[1] || "").trim();

      if (Number.isFinite(primaryNum) && primaryNum > 0 && primaryNum < 1e9) {
        const cleanStmt = stripDirectTextReferences(line).replace(/\.$/, "");
        // Turn statement into a quantitative question without quoting the source phrase directly
        if (numbers.length >= 2 && rhsNumMatch) {
          const prefixPart = cleanStmt.split("=")[0].trim();
          const { correctOption, distractors } = buildNumericDistractors(primaryNum, detectedUnit, idx);
          const qText =
            level === "Beginner"
              ? `What value satisfies ${prefixPart}?`
              : level === "Intermediate"
              ? `Determine the exact result for ${prefixPart}.`
              : `Evaluate ${prefixPart} and identify the accurate quantitative result.`;
          numericals.push({
            type: "numerical",
            question: qText,
            correctAns: correctOption,
            distractors,
            explanation: `Evaluating ${prefixPart} yields ${correctOption}. (${cleanStmt}).`
          });
        } else if (numbers.length === 1 && unitHit) {
          // Single quantitative value in domain statement: test the numerical value/threshold
          const maskedStmt = cleanStmt.replace(
            new RegExp(`\\b${numbers[0].replace(".", "\\.")}\\s*${detectedUnit ? detectedUnit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : ""}`, "i"),
            "___"
          );
          if (maskedStmt.includes("___") && maskedStmt.length >= 18) {
            const { correctOption, distractors } = buildNumericDistractors(primaryNum, detectedUnit, idx);
            numericals.push({
              type: "numerical",
              question: `What quantitative value completes this relationship: ${maskedStmt}?`,
              correctAns: correctOption,
              distractors,
              explanation: `${cleanStmt}.`
            });
          }
        } else if (numbers.length >= 2) {
          // Pair of numbers in a problem statement (e.g. "mass 4 kg and velocity 3 m/s") — test derived product/ratio sum if appropriate or specific magnitude
          const a = Number(numbers[0]);
          const b = Number(numbers[1]);
          if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0 && a < 1e6 && b < 1e6) {
            let computed = primaryNum;
            let opDesc = cleanStmt;
            if (/\b(product|multiplied|times|power|work|force|fee|energy)\b/i.test(cleanStmt) && !rhsNumMatch && numbers.length === 2) {
              computed = a * b;
              opDesc = `combining ${a} and ${b} from ${cleanStmt}`;
            }
            const { correctOption, distractors } = buildNumericDistractors(computed, detectedUnit, idx);
            const qStem =
              level === "Advanced"
                ? `Analyze the numerical parameters (${cleanStmt.replace(String(computed), "?")}) and determine the accurate result.`
                : `Solve the quantitative problem: ${cleanStmt.replace(new RegExp(`\\b${formatNum(primaryNum)}\\b`), "?")}.`;
            numericals.push({
              type: "numerical",
              question: qStem.includes("?") ? qStem : `What is the resulting numerical value for: ${cleanStmt}?`,
              correctAns: correctOption,
              distractors,
              explanation: `${opDesc} evaluates to ${correctOption}.`
            });
          }
        }
      }
    }
  }

  return numericals;
}

// Build level-calibrated questions for extracted PDF/Word images & diagrams
function buildImageQuestions(images = [], difficulty = "Intermediate", topic = "Subject") {
  if (!Array.isArray(images) || images.length === 0) return [];
  const level = normalizeDifficulty(difficulty);
  const results = [];

  images.forEach((img, idx) => {
    if (!img || !img.dataUrl) return;
    const rawContext = stripDirectTextReferences(img.context || img.caption || "");
    const contextSentences = rawContext
      .split(/(?<=[.?!])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 16 && !isMetadataLine(s));

    const keySentence = contextSentences[0] || stripDirectTextReferences(img.caption || `${topic} diagram`);
    const isVisualNumerical = /\b(calculate|numerical|find|solve|circuit|graph|axis|slope|velocity|force|ohm|voltage|current|equation|\d+)\b/i.test(
      `${img.caption || ""} ${rawContext}`
    );

    let qText = "";
    let correctAns = "";
    if (isVisualNumerical) {
      qText =
        level === "Beginner"
          ? `Examine the diagram shown below. Which concept or quantity is illustrated?`
          : level === "Intermediate"
          ? `Analyze the figure below. Which relationship or quantitative principle governs the illustrated system?`
          : `Evaluate the visual numerical/diagram shown below. Which analytical conclusion accurately applies to this configuration?`;
      correctAns = keySentence.length > 140 ? keySentence.slice(0, 137) + "..." : keySentence;
    } else {
      qText =
        level === "Beginner"
          ? `Identify the primary mechanism or component depicted in the figure below (${topic}).`
          : level === "Intermediate"
          ? `Based on the architecture or workflow illustrated below, what key behavior does it demonstrate?`
          : `Analyze the technical figure below. Which design invariant or operational behavior must hold for this system?`;
      correctAns = keySentence.length > 140 ? keySentence.slice(0, 137) + "..." : keySentence;
    }

    const otherContext = contextSentences[1] || "";
    const distractors = [
      otherContext && otherContext !== correctAns
        ? `It exclusively models an unrelated static state: ${otherContext.slice(0, 80)}`
        : `It eliminates intermediate state transitions in favor of unconstrained linear polling.`,
      `It indicates zero dependency between input variables and the resulting system output.`,
      `It reverses standard flow direction so feedback bypasses verification checks.`
    ];

    results.push({
      type: "image",
      question: qText,
      question_image: img.dataUrl,
      correctAns: correctAns || `Core ${topic} concept illustrated in Figure ${idx + 1}`,
      distractors,
      explanation: keySentence
        ? `Visual analysis verifies: ${keySentence}`
        : `The diagram illustrates key structural relationships within ${topic}.`
    });
  });

  return results;
}

// Extract clean theory statements and generate level-calibrated, standalone MCQs
function extractTheoryQuestions(bodyLines, topic, difficulty) {
  const level = normalizeDifficulty(difficulty);
  const bodyText = bodyLines.join(" ");

  const rawSentences = bodyText
    .split(/(?<=[.?!])\s+(?=[A-Z0-9])/)
    .map((s) => stripDirectTextReferences(s.trim().replace(/^[\*\-\d\.\s]+/, "")))
    .filter((s) => {
      const words = s.split(/\s+/);
      if (words.length < 7 || words.length > 55) return false;
      if (isMetadataLine(s)) return false;
      return true;
    });

  // Collect predicates & terms from across the document to construct realistic domain distractors
  const predicatesPool = [];
  const subjectsPool = [];
  const parsedStatements = [];

  for (const stmt of rawSentences) {
    const match = stmt.match(
      /^(.*?)\s+(is defined as|is used for|is used to|refers to|means|allows|enables|uses|consists of|demonstrates|provides|shows|represents|prevents|ensures|requires|calculates|maintains|stores|transfers|is|are)\s+(.*)$/i
    );
    if (match && match[1].trim().length >= 3 && match[3].trim().length >= 10) {
      const subject = match[1].trim().replace(/^(Module \d+:|Chapter \d+:|\w+:\s*)/i, "").trim();
      const verb = match[2].trim().toLowerCase();
      const predicate = match[3].trim().replace(/\.$/, "");
      if (subject.length >= 3 && subject.length <= 75 && predicate.length >= 10) {
        subjectsPool.push(subject);
        predicatesPool.push({ subject, verb, predicate });
        parsedStatements.push({ stmt, subject, verb, predicate });
      }
    } else {
      parsedStatements.push({ stmt, subject: "", verb: "", predicate: "" });
    }
  }

  const pickDistractors = (selfIndex, selfCorrect, selfSubject) => {
    const chosen = [];
    // First prefer real predicates from other concepts in the same document!
    for (let offset = 1; offset <= predicatesPool.length && chosen.length < 3; offset++) {
      const other = predicatesPool[(selfIndex + offset) % predicatesPool.length];
      if (!other || other.subject.toLowerCase() === String(selfSubject).toLowerCase()) continue;
      const cand = `${other.verb.startsWith("is") ? "" : other.verb.charAt(0).toUpperCase() + other.verb.slice(1) + " "}${other.predicate}`.trim();
      const normalized = cand.length > 145 ? cand.slice(0, 142) + "..." : cand;
      if (
        normalized.toLowerCase() !== selfCorrect.toLowerCase() &&
        !chosen.some((c) => c.toLowerCase() === normalized.toLowerCase())
      ) {
        chosen.push(normalized);
      }
    }

    // Next pick other full statements modified slightly if still short
    for (let offset = 1; offset <= rawSentences.length && chosen.length < 3; offset++) {
      const otherStmt = rawSentences[(selfIndex + offset * 2) % rawSentences.length];
      if (!otherStmt || otherStmt.toLowerCase() === selfCorrect.toLowerCase()) continue;
      const snippet = otherStmt.length > 135 ? otherStmt.slice(0, 132) + "..." : otherStmt;
      if (!chosen.some((c) => c.toLowerCase() === snippet.toLowerCase())) {
        chosen.push(snippet);
      }
    }

    const domainFallbacks = [
      `Bypasses verification checks by keeping state unvalidated across ${topic} boundaries.`,
      `Applies static unindexed lookups regardless of dynamic input conditions in ${topic}.`,
      `Requires manual synchronous resets before each ${topic} execution cycle.`
    ];
    let fbIdx = 0;
    while (chosen.length < 3) {
      chosen.push(domainFallbacks[fbIdx++ % domainFallbacks.length]);
    }
    return chosen.slice(0, 3);
  };

  const questions = [];

  // Primary pass: Conceptual / analytical questions (zero "According to the reference text" wording!)
  parsedStatements.forEach((item, idx) => {
    const { stmt, subject, verb, predicate } = item;
    if (subject && predicate) {
      const formattedPred = (verb.startsWith("is") ? "" : verb.charAt(0).toUpperCase() + verb.slice(1) + " ") + predicate;
      let qText = "";
      if (level === "Beginner") {
        qText =
          idx % 2 === 0
            ? `What best defines or describes ${subject} in ${topic}?`
            : `In ${topic}, what is the primary function of ${subject}?`;
      } else if (level === "Intermediate") {
        qText =
          idx % 2 === 0
            ? `How does ${subject} operate within ${topic}?`
            : `Which mechanism accurately characterizes how ${subject} contributes to ${topic}?`;
      } else {
        qText =
          idx % 2 === 0
            ? `Which critical property or constraint distinguishes ${subject} under ${topic} design requirements?`
            : `Evaluate the operational behavior of ${subject} in ${topic}: which statement is technically accurate?`;
      }

      questions.push({
        type: "theory",
        question: qText,
        correctAns: formattedPred,
        distractors: pickDistractors(idx, formattedPred, subject),
        explanation: `${subject} ${verb} ${predicate}.`
      });
    } else {
      const qText =
        level === "Beginner"
          ? `Which foundational concept in ${topic} is correct?`
          : level === "Intermediate"
          ? `Which technical statement accurately applies to ${topic}?`
          : `Which advanced principle holds true regarding ${topic} architecture and behavior?`;

      questions.push({
        type: "theory",
        question: qText,
        correctAns: stmt,
        distractors: pickDistractors(idx, stmt, ""),
        explanation: `${stmt}`
      });
    }
  });

  // Secondary angle pass (Identification / reverse questions: give the mechanism -> ask for the concept name!)
  // Enables deep expansion up to 100 unique questions without duplicating question stems
  parsedStatements.forEach((item, idx) => {
    const { subject, verb, predicate } = item;
    if (!subject || !predicate || subjectsPool.length < 2) return;

    const cleanPred = predicate.charAt(0).toLowerCase() + predicate.slice(1);
    const reverseStem =
      level === "Beginner"
        ? `Which term in ${topic} ${verb} ${cleanPred}?`
        : level === "Intermediate"
        ? `Which component or mechanism is responsible when a system ${verb} ${cleanPred}?`
        : `Identify the specific ${topic} construct whose defining behavior ${verb} ${cleanPred}:`;

    const wrongSubjects = [];
    for (let offset = 1; offset <= subjectsPool.length && wrongSubjects.length < 3; offset++) {
      const cand = subjectsPool[(idx + offset) % subjectsPool.length];
      if (cand && cand.toLowerCase() !== subject.toLowerCase() && !wrongSubjects.includes(cand)) {
        wrongSubjects.push(cand);
      }
    }
    const fallbacks = ["Static Buffer Layer", "Manual Dispatch Controller", "Sequential Hash Proxy"];
    let fi = 0;
    while (wrongSubjects.length < 3) {
      const fb = fallbacks[fi++];
      if (fb.toLowerCase() !== subject.toLowerCase()) wrongSubjects.push(fb);
    }

    questions.push({
      type: "theory",
      question: reverseStem,
      correctAns: subject,
      distractors: wrongSubjects.slice(0, 3),
      explanation: `${subject} ${verb} ${predicate}.`
    });
  });

  return questions;
}

function finalizeMcqObject(raw, idx) {
  const correctIdx = (idx * 3 + 1) % 4;
  const options = [];
  let d = 0;
  for (let i = 0; i < 4; i++) {
    if (i === correctIdx) {
      options.push(raw.correctAns);
    } else {
      options.push(raw.distractors[d++] || `Alternative choice ${i + 1}`);
    }
  }
  return {
    question: stripDirectTextReferences(raw.question),
    question_image: raw.question_image || "",
    options,
    option_images: ["", "", "", ""],
    correct_option: correctIdx,
    explanation: stripDirectTextReferences(raw.explanation || ""),
    category_type: raw.type || "theory"
  };
}

function analyzeAndGenerateMCQs({ notes = "", topic = "", difficulty = "Intermediate", count = 5, images = [] }) {
  const targetCount = Math.min(Math.max(parseInt(count, 10) || 5, 1), 100);
  const level = normalizeDifficulty(difficulty);

  const cleaned = String(notes || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = cleaned.split("\n").map((l) => l.trim()).filter(Boolean);
  const bodyLines = rawLines.filter((l) => !isMetadataLine(l));

  let detectedTopic = String(topic || "").trim();
  if (!detectedTopic || ["web3", "general", "course module"].includes(detectedTopic.toLowerCase())) {
    const candidate = bodyLines.slice(0, 5).find((l) => l.length >= 12 && l.length <= 100 && !l.endsWith("."));
    detectedTopic = candidate ? candidate.replace(/^(Module \d+:|Chapter \d+:)\s*/i, "") : "Subject Mastery";
  }

  const numericalPool = extractNumericalProblems(bodyLines, level);
  const imagePool = buildImageQuestions(images, level, detectedTopic);
  const theoryPool = extractTheoryQuestions(bodyLines, detectedTopic, level);

  // Interleave numericals, images, and theory fairly so all analyzed modalities appear
  const combinedRaw = [];
  const maxLen = Math.max(numericalPool.length, imagePool.length, theoryPool.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < numericalPool.length) combinedRaw.push(numericalPool[i]);
    if (i < imagePool.length) combinedRaw.push(imagePool[i]);
    if (i < theoryPool.length) combinedRaw.push(theoryPool[i]);
  }

  // Deduplicate by question stem
  const seenStems = new Set();
  const uniqueRaw = [];
  for (const item of combinedRaw) {
    const key = stripDirectTextReferences(item.question).toLowerCase();
    if (!key || seenStems.has(key)) continue;
    seenStems.add(key);
    uniqueRaw.push(item);
    if (uniqueRaw.length >= targetCount) break;
  }

  // If educator requested up to 100 and source material was concise, synthesize additional varied numerical/conceptual angles
  let variationRound = 1;
  while (uniqueRaw.length < targetCount && combinedRaw.length > 0 && variationRound <= 5) {
    for (let i = 0; i < combinedRaw.length && uniqueRaw.length < targetCount; i++) {
      const base = combinedRaw[i];
      let variant = null;

      if (base.type === "numerical") {
        // Generate scaled numerical variant with recomputed values if possible
        const numMatch = base.correctAns.match(/^(-?\d+(?:\.\d+)?)(.*)$/);
        if (numMatch) {
          const origNum = Number(numMatch[1]);
          const unit = (numMatch[2] || "").trim();
          const multiplier = variationRound + 1;
          const newVal = origNum * multiplier;
          const { correctOption, distractors } = buildNumericDistractors(newVal, unit, variationRound + i);
          variant = {
            type: "numerical",
            question: `[Scaled Variant x${multiplier}] ${base.question} (with primary magnitude scaled by factor ${multiplier})`,
            correctAns: correctOption,
            distractors,
            explanation: `Scaling the baseline result (${base.correctAns}) by factor ${multiplier} produces ${correctOption}.`
          };
        }
      } else {
        const scenarioStems = [
          `In a practical ${detectedTopic} evaluation, which outcome corresponds to: "${base.correctAns.slice(0, 70)}..."?`,
          `Which technical assessment option is true concerning ${detectedTopic} (#${uniqueRaw.length + 1})?`,
          `When applying ${level.toLowerCase()}-level ${detectedTopic} principles, which behavior is verified?`
        ];
        const stem = scenarioStems[(i + variationRound) % scenarioStems.length];
        if (!seenStems.has(stem.toLowerCase())) {
          variant = {
            ...base,
            question: stem
          };
        }
      }

      if (variant) {
        const key = variant.question.toLowerCase();
        if (!seenStems.has(key)) {
          seenStems.add(key);
          uniqueRaw.push(variant);
        }
      }
    }
    variationRound++;
  }

  const questions = uniqueRaw.slice(0, targetCount).map((item, idx) => finalizeMcqObject(item, idx));

  return {
    topic: detectedTopic,
    difficulty: level,
    questions,
    analysis: {
      theoryQuestions: questions.filter((q) => q.category_type === "theory").length,
      numericalQuestions: questions.filter((q) => q.category_type === "numerical").length,
      imageQuestions: questions.filter((q) => q.category_type === "image").length
    }
  };
}

module.exports = {
  evaluateMathExpr,
  stripDirectTextReferences,
  normalizeDifficulty,
  analyzeAndGenerateMCQs
};
