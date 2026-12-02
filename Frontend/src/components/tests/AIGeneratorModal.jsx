import React, { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  FiX,
  FiZap,
  FiCheckCircle,
  FiTrash2,
  FiPlus,
  FiRefreshCw,
  FiUpload,
  FiDownload,
  FiKey,
  FiCheck,
  FiImage
} from "react-icons/fi";
import { toast } from "react-toastify";
import {
  generateQuestionsFromNotes,
  extractDocumentText,
  analyzeSignalsLocally,
  clampQuestionCount,
  normalizeDifficultyLevel
} from "../../utils/aiQuestionGenerator";

const DIFFICULTY_HINTS = {
  Beginner: "Foundational concepts, direct definitions & 1-step sums",
  Intermediate: "Applied mechanisms, comparisons & multi-step numericals",
  Advanced: "Edge cases, analytical derivations & visual synthesis"
};

const AIGeneratorModal = ({
  isOpen,
  onClose,
  onAddQuestions,
  isDarkMode,
  initialTopic = "",
  initialDifficulty = "Intermediate"
}) => {
  const [notesText, setNotesText] = useState("");
  const [topic, setTopic] = useState(initialTopic || "Web3 & Computer Science");
  const [difficulty, setDifficulty] = useState(normalizeDifficultyLevel(initialDifficulty));
  const [countInput, setCountInput] = useState("5");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isExtractingDoc, setIsExtractingDoc] = useState(false);
  const [docMeta, setDocMeta] = useState(null);
  const [extractedImages, setExtractedImages] = useState([]);
  const [generatedQuestions, setGeneratedQuestions] = useState([]);
  const [progressInfo, setProgressInfo] = useState(null);
  const [apiKey, setApiKey] = useState(() => localStorage.getItem("edusphere_gemini_key") || "");
  const [showKeyInput, setShowKeyInput] = useState(false);

  const fileInputRef = useRef(null);
  const previewEndRef = useRef(null);

  useEffect(() => {
    if (isOpen && initialDifficulty) {
      setDifficulty(normalizeDifficultyLevel(initialDifficulty));
    }
  }, [isOpen, initialDifficulty]);

  useEffect(() => {
    if (isGenerating && previewEndRef.current) {
      previewEndRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [generatedQuestions.length, isGenerating]);

  const liveSignals = React.useMemo(() => {
    if (docMeta?.analysis) {
      return {
        theoryCount: docMeta.analysis.theoryCount || 0,
        numericalCount: docMeta.analysis.numericalCount || 0,
        imageCount: extractedImages.length
      };
    }
    return analyzeSignalsLocally(notesText, extractedImages.length);
  }, [docMeta, notesText, extractedImages.length]);

  if (!isOpen) return null;

  const targetCount = clampQuestionCount(countInput, 5);

  const handleCountChange = (e) => {
    const raw = e.target.value;
    if (raw === "") {
      setCountInput("");
      return;
    }
    const digits = raw.replace(/[^0-9]/g, "");
    if (!digits) {
      setCountInput("");
      return;
    }
    const num = parseInt(digits, 10);
    if (num > 100) {
      setCountInput("100");
    } else {
      setCountInput(String(num));
    }
  };

  const handleCountBlur = () => {
    setCountInput(String(clampQuestionCount(countInput, 5)));
  };

  const handleSaveApiKey = (key) => {
    setApiKey(key);
    if (key.trim()) {
      localStorage.setItem("edusphere_gemini_key", key.trim());
      toast.success("Gemini API key saved locally in browser!");
    } else {
      localStorage.removeItem("edusphere_gemini_key");
      toast.info("Cleared custom Gemini API key.");
    }
  };

  const handleNotesFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsExtractingDoc(true);
    try {
      const res = await extractDocumentText(file);
      const imgs = Array.isArray(res?.images) ? res.images : [];
      setExtractedImages(imgs);

      if (res?.text || imgs.length > 0) {
        setNotesText(res.text || "");
        setDocMeta({
          fileName: res.fileName,
          pages: res.pages || 1,
          wordCount: res.wordCount || (res.text ? res.text.split(/\s+/).filter(Boolean).length : 0),
          analysis: res.analysis || analyzeSignalsLocally(res.text || "", imgs.length)
        });

        const lines = (res.text || "").split("\n").map((l) => l.trim()).filter(Boolean);
        const titleCandidate = lines.find(
          (l) => l.length >= 10 && l.length <= 110 && !l.endsWith(".") && !l.includes("@") && !/^[0-9\s*]+$/.test(l)
        );
        if (titleCandidate) {
          setTopic(titleCandidate);
        }

        const sig = res.analysis || analyzeSignalsLocally(res.text || "", imgs.length);
        toast.success(
          `Analyzed ${file.name}: ${sig.theoryCount} theory lines, ${sig.numericalCount} numericals/sums, ${imgs.length} image(s)!`
        );
      }
    } catch (err) {
      console.error("Document extraction error:", err);
      toast.error("Failed to extract document: " + err.message);
    } finally {
      setIsExtractingDoc(false);
    }
  };

  const handleLoadSampleNotes = () => {
    const sample = `Module 1: Blockchain Architecture & Quantitative Gas Mechanics
Blockchain is a decentralized, distributed, and append-only ledger that maintains an immutable record of transactions across a peer-to-peer network.
Decentralized Consensus: Transactions are verified by cryptographic consensus algorithms (e.g. Proof of Stake, Proof of Work) rather than a central clearinghouse.
Merkle Trees: Transactions in a block are organized into Merkle Trees, allowing logarithmic O(log n) cryptographic proof of transaction inclusion.
EVM Storage is persistent on the blockchain and consumes 20000 gas per new storage slot write.
EVM Memory is temporary volatile memory that clears between function executions and consumes low gas.
EIP-1559 Transaction Fee = 21000 * 25 = 525000 gwei
Block Throughput Rate = 1500 / 12 = 125 tx/sec

Module 2: Solidity Security & Token Standards
Checks-Effects-Interactions (CEI): Updating state variables before executing external calls protects contracts against reentrancy exploits.
Solidity 0.8+ Checked Arithmetic: Arithmetic operations automatically revert upon overflow or underflow unless explicitly wrapped in an unchecked block.
ERC-20 Token Standard: Fungible tokens with identical unit value that use the allowance mapping to permit third-party spenders to transfer tokens.
ERC-721 Token Standard: Non-fungible tokens representing unique digital assets where each item is identified by a unique tokenId.`;
    setNotesText(sample);
    setExtractedImages([]);
    setTopic("Web3 & Blockchain Architecture");
    setDocMeta({
      fileName: "Edusphere_Sample_Test_Notes.pdf",
      pages: 2,
      wordCount: 195,
      analysis: analyzeSignalsLocally(sample, 0)
    });
    toast.success("Loaded sample theory & numerical notes into analyzer!");
  };

  const handleGenerate = async () => {
    if ((!notesText || notesText.trim().length < 15) && extractedImages.length === 0) {
      toast.warn("Please paste or upload a PDF, Word, dataset, or notes (at least 15 characters or an image).");
      return;
    }

    const clampedCount = clampQuestionCount(countInput, 5);
    setCountInput(String(clampedCount));
    setIsGenerating(true);
    setGeneratedQuestions([]);
    setProgressInfo({
      stage: "analyzing",
      label: `Analyzing theory, numericals & ${extractedImages.length} image(s) at ${difficulty} level...`,
      completed: 0,
      total: clampedCount
    });

    try {
      const questions = await generateQuestionsFromNotes(notesText, {
        topic: topic.trim() || "Course Module",
        difficulty,
        count: clampedCount,
        apiKey: apiKey.trim(),
        images: extractedImages,
        onProgress: (info) => {
          setProgressInfo(info);
        },
        onQuestionPop: (q, done, total) => {
          setGeneratedQuestions((prev) => [...prev, q]);
          setProgressInfo({
            stage: "popping",
            label: `Popping ${difficulty} Question ${done} of ${total}...`,
            completed: done,
            total
          });
        }
      });

      if (!questions || questions.length === 0) {
        toast.error("Could not extract questions from the provided content. Try providing more details.");
      } else {
        setGeneratedQuestions(questions);
        toast.success(`Generated ${questions.length} ${difficulty}-level questions!`);
      }
    } catch (err) {
      toast.error("Generation error: " + err.message);
    } finally {
      setIsGenerating(false);
      setProgressInfo(null);
    }
  };

  const handleDeleteGeneratedQuestion = (idx) => {
    setGeneratedQuestions((prev) => prev.filter((_, i) => i !== idx));
    toast.info("Question removed from preview.");
  };

  const handleApplyQuestions = (mode) => {
    if (generatedQuestions.length === 0) {
      toast.warn("No questions to apply.");
      return;
    }
    onAddQuestions(generatedQuestions, mode);
    onClose();
  };

  const getCategoryBadge = (type) => {
    if (type === "numerical") {
      return {
        label: "🔢 Numerical / Sum",
        cls: isDarkMode ? "bg-blue-500/20 text-blue-300 border-blue-400/30" : "bg-blue-50 text-blue-700 border-blue-200"
      };
    }
    if (type === "image") {
      return {
        label: "🖼️ Image / Diagram",
        cls: isDarkMode ? "bg-purple-500/20 text-purple-300 border-purple-400/30" : "bg-purple-50 text-purple-700 border-purple-200"
      };
    }
    return {
      label: "📘 Theory",
      cls: isDarkMode ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30" : "bg-emerald-50 text-emerald-700 border-emerald-200"
    };
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className={`w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl shadow-2xl border overflow-hidden ${isDarkMode ? "bg-gray-900 border-gray-700 text-white" : "bg-white border-amber-200 text-gray-900"
            }`}
        >
          {/* Header */}
          <div className={`flex items-center justify-between p-6 border-b bg-gradient-to-r from-amber-500/10 via-amber-400/5 to-transparent ${
            isDarkMode ? "border-gray-700/50" : "border-slate-200"
          }`}>
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-300 text-black shadow-lg shadow-amber-400/25">
                <FiZap className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-xl font-black flex items-center gap-2 flex-wrap">
                  <span>AI Question Generator</span>
                  <span className={`text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 rounded-full border ${
                    isDarkMode ? "bg-amber-400/20 text-amber-300 border-amber-400/30" : "bg-amber-100 text-amber-800 border-amber-300"
                  }`}>
                    PDF • Word • Theory • Sums • Images
                  </span>
                </h2>
                <p className={`text-xs mt-0.5 ${isDarkMode ? "text-gray-400" : "text-slate-600"}`}>
                  Upload PDF or Word (.docx, .doc) notes to analyze sums, theory &amp; images into 1–100 level-matched MCQs
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className={`p-2.5 rounded-xl transition-colors ${isDarkMode ? "hover:bg-gray-700/40 text-gray-400 hover:text-white" : "hover:bg-slate-100 text-slate-500 hover:text-slate-900"}`}
            >
              <FiX className="w-5 h-5" />
            </button>
          </div>

          {/* Modal Body */}
          <div className="p-6 space-y-5 overflow-y-auto flex-1">
            {/* AI Engine & Gemini API Key Settings Bar */}
            <div className={`p-3.5 rounded-2xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
              isDarkMode ? "border-amber-500/30 bg-amber-500/5" : "border-amber-200 bg-amber-50/70"
            }`}>
              <div className="flex items-center gap-2">
                <div className={`w-2.5 h-2.5 rounded-full ${apiKey ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
                <span className={`font-semibold ${isDarkMode ? "text-gray-200" : "text-slate-800"}`}>
                  AI Model: {apiKey ? "Google Gemini 1.5 Flash (Multimodal Vision + Math)" : "Edusphere Deep Analyzer (Theory + Numericals + Images)"}
                </span>
                {apiKey && (
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                    isDarkMode ? "bg-emerald-500/20 text-emerald-300" : "bg-emerald-100 text-emerald-700"
                  }`}>
                    API Key Active
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowKeyInput(!showKeyInput)}
                  className={`text-xs font-bold flex items-center gap-1 transition-colors ${
                    isDarkMode ? "text-amber-400 hover:text-amber-300" : "text-amber-700 hover:text-amber-800"
                  }`}
                >
                  <FiKey className="w-3.5 h-3.5" />
                  <span>{showKeyInput ? "Hide AI Key" : apiKey ? "Change API Key" : "Add Gemini Key (Recommended)"}</span>
                </button>
              </div>
            </div>

            {/* Collapsible Gemini API Key input */}
            {showKeyInput && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                className={`p-4 rounded-2xl border space-y-2 text-xs ${
                  isDarkMode ? "bg-gray-800/80 border-gray-700" : "bg-slate-50 border-slate-200"
                }`}
              >
                <div className="flex items-center justify-between">
                  <label className={`font-bold ${isDarkMode ? "text-gray-300" : "text-slate-700"}`}>Google Gemini API Key (Stored securely in your browser)</label>
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`hover:underline text-[11px] font-semibold ${isDarkMode ? "text-amber-400" : "text-amber-700"}`}
                  >
                    Get Free Gemini Key ↗
                  </a>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder="AIzaSy..."
                    value={apiKey}
                    onChange={(e) => handleSaveApiKey(e.target.value)}
                    className={`flex-1 p-2.5 rounded-xl border font-mono text-xs focus:outline-none focus:border-amber-400 ${
                      isDarkMode ? "bg-gray-900 border-gray-700 text-white" : "bg-white border-slate-300 text-slate-900"
                    }`}
                  />
                  {apiKey && (
                    <button
                      type="button"
                      onClick={() => handleSaveApiKey("")}
                      className="px-3 py-2 rounded-xl bg-red-500/20 text-red-300 hover:bg-red-500/30 text-xs font-bold"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-gray-400">
                  With Gemini active, uploaded PDF diagrams and numerical problem images are visually read by Multimodal Vision AI.
                </p>
              </motion.div>
            )}

            {/* Input Controls Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                  Detected / Set Topic *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Thermodynamics & Numericals"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className={`w-full p-3 rounded-xl text-xs border focus:outline-none transition-all ${isDarkMode
                    ? "bg-gray-800 border-gray-700 text-white focus:border-amber-400"
                    : "bg-gray-50 border-gray-300 text-gray-900 focus:border-amber-500"
                    }`}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-400">
                    Target Question Count
                  </label>
                  <span className="text-[10px] font-bold text-amber-500">Min 1 • Max 100</span>
                </div>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={countInput}
                  onChange={handleCountChange}
                  onBlur={handleCountBlur}
                  placeholder="Enter 1 - 100"
                  className={`w-full p-3 rounded-xl text-xs font-bold border focus:outline-none transition-all ${isDarkMode
                    ? "bg-gray-800 border-gray-700 text-white focus:border-amber-400"
                    : "bg-gray-50 border-gray-300 text-gray-900 focus:border-amber-500"
                    }`}
                />
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {[5, 15, 30, 50, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCountInput(String(preset))}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${
                        targetCount === preset
                          ? "bg-amber-400 text-black border-amber-400"
                          : isDarkMode
                          ? "bg-gray-800 border-gray-700 text-gray-300 hover:border-amber-400/50"
                          : "bg-slate-100 border-slate-200 text-slate-600 hover:border-amber-400"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1.5">
                  Difficulty Level
                </label>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value)}
                  className={`w-full p-3 rounded-xl text-xs font-bold border focus:outline-none transition-all ${isDarkMode
                    ? "bg-gray-800 border-gray-700 text-white focus:border-amber-400"
                    : "bg-gray-50 border-gray-300 text-gray-900 focus:border-amber-500"
                    }`}
                >
                  <option value="Beginner">Beginner</option>
                  <option value="Intermediate">Intermediate</option>
                  <option value="Advanced">Advanced</option>
                </select>
                <p className={`text-[10px] mt-1.5 leading-tight ${isDarkMode ? "text-gray-400" : "text-slate-500"}`}>
                  {DIFFICULTY_HINTS[difficulty]}
                </p>
              </div>
            </div>

            {/* Document / Notes Input Area */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-400">
                    Document Text, Numericals &amp; Diagrams *
                  </label>
                  {docMeta && (
                    <span className="text-[11px] text-emerald-400 font-semibold bg-emerald-500/10 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                      <FiCheck className="w-3 h-3" />
                      <span>{docMeta.fileName} ({docMeta.pages}p • {docMeta.wordCount} words)</span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href="/Edusphere_Sample_Test_Notes.pdf"
                    download="Edusphere_Sample_Test_Notes.pdf"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`text-xs flex items-center gap-1 font-semibold transition-colors ${isDarkMode ? "text-amber-400 hover:text-amber-300" : "text-amber-700 hover:text-amber-800"}`}
                  >
                    <FiDownload className="w-3.5 h-3.5" />
                    <span>Sample 2-Page PDF</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleLoadSampleNotes}
                    className={`text-xs flex items-center gap-1 font-semibold transition-colors ${isDarkMode ? "text-amber-300 hover:text-amber-200" : "text-amber-700 hover:text-amber-800"}`}
                  >
                    <FiZap className="w-3.5 h-3.5" />
                    <span>⚡ Load Sample Notes</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isExtractingDoc}
                    className={`text-xs font-bold flex items-center gap-1 transition-colors px-2.5 py-1 rounded-lg border ${
                      isDarkMode ? "text-amber-400 hover:text-amber-300 bg-amber-400/15 border-amber-400/30" : "text-amber-800 hover:bg-amber-200 bg-amber-100 border-amber-300"
                    }`}
                  >
                    {isExtractingDoc ? (
                      <FiRefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FiUpload className="w-3.5 h-3.5" />
                    )}
                    <span>{isExtractingDoc ? "Extracting & Analyzing..." : "Upload .PDF / .Word (.docx, .doc)"}</span>
                  </button>
                </div>

                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleNotesFileUpload}
                  accept=".pdf,.docx,.doc"
                  className="hidden"
                />
              </div>

              <textarea
                rows="6"
                placeholder="Paste lecture notes, equations/sums, or upload a .PDF or .Word (.docx / .doc) file..."
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                className={`w-full p-4 rounded-xl text-xs leading-relaxed border focus:outline-none transition-all ${isDarkMode
                  ? "bg-gray-800 border-gray-700 text-gray-200 focus:border-amber-400"
                  : "bg-gray-50 border-gray-300 text-gray-900 focus:border-amber-500"
                  }`}
              />

              {/* Live Content Analysis Signal Pills & Extracted PDF/Word Images */}
              {(notesText.trim().length > 0 || extractedImages.length > 0) && (
                <div className={`mt-3 p-3 rounded-2xl border space-y-2.5 ${
                  isDarkMode ? "bg-gray-800/50 border-gray-700/70" : "bg-slate-50 border-slate-200"
                }`}>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                    <span className={isDarkMode ? "text-gray-400" : "text-slate-600"}>Content Signals Detected:</span>
                    <span className={`px-2.5 py-0.5 rounded-full border ${
                      isDarkMode ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                    }`}>
                      📘 {liveSignals.theoryCount} Theory Lines
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full border ${
                      isDarkMode ? "bg-blue-500/15 text-blue-300 border-blue-500/30" : "bg-blue-50 text-blue-700 border-blue-200"
                    }`}>
                      🔢 {liveSignals.numericalCount} Numericals / Sums
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full border ${
                      isDarkMode ? "bg-purple-500/15 text-purple-300 border-purple-500/30" : "bg-purple-50 text-purple-700 border-purple-200"
                    }`}>
                      🖼️ {extractedImages.length} Extracted Image(s)
                    </span>
                  </div>

                  {extractedImages.length > 0 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      {extractedImages.map((img, i) => (
                        <div
                          key={img.id || i}
                          className={`shrink-0 rounded-xl border p-1.5 flex items-center gap-2 ${
                            isDarkMode ? "bg-gray-900 border-gray-700" : "bg-white border-slate-200"
                          }`}
                        >
                          <img
                            src={img.dataUrl}
                            alt={img.caption || `Figure ${i + 1}`}
                            className="w-12 h-12 object-cover rounded-lg border border-amber-400/30"
                          />
                          <div className="max-w-[140px]">
                            <div className="text-[10px] font-bold truncate flex items-center gap-1">
                              <FiImage className="w-3 h-3 text-purple-400 shrink-0" />
                              <span>Page {img.page || 1}</span>
                            </div>
                            <div className={`text-[10px] truncate ${isDarkMode ? "text-gray-400" : "text-slate-500"}`}>
                              {img.caption || "Diagram / Numerical"}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Generate Trigger Button */}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleGenerate}
                disabled={isGenerating || (!notesText.trim() && extractedImages.length === 0) || isExtractingDoc}
                className={`px-6 py-3 rounded-xl text-xs font-bold flex items-center gap-2 shadow-md transition-all ${!isGenerating && (notesText.trim() || extractedImages.length > 0) && !isExtractingDoc
                  ? "bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-black shadow-amber-500/20 active:scale-95 cursor-pointer"
                  : "bg-gray-700 text-gray-400 cursor-not-allowed"
                  }`}
              >
                {isGenerating ? (
                  <>
                    <FiRefreshCw className="w-4 h-4 animate-spin" />
                    <span>Analyzing &amp; Generating ({generatedQuestions.length}/{targetCount})...</span>
                  </>
                ) : (
                  <>
                    <FiZap className="w-4 h-4" />
                    <span>⚡ Analyze &amp; Generate {targetCount} {difficulty} Question{targetCount > 1 ? "s" : ""}</span>
                  </>
                )}
              </button>
            </div>

            {/* Live Progress Bar While Analyzing & Popping Questions */}
            {isGenerating && progressInfo && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                className={`p-4 rounded-2xl border space-y-2.5 ${
                  isDarkMode ? "bg-amber-500/10 border-amber-400/30" : "bg-amber-50 border-amber-300"
                }`}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping" />
                    <span className={isDarkMode ? "text-amber-300" : "text-amber-800"}>{progressInfo.label}</span>
                  </div>
                  <span className="font-mono text-amber-500">
                    {progressInfo.completed}/{progressInfo.total}
                  </span>
                </div>
                <div className={`w-full h-2 rounded-full overflow-hidden ${isDarkMode ? "bg-gray-800" : "bg-amber-200/70"}`}>
                  <motion.div
                    className="h-full bg-gradient-to-r from-amber-500 via-orange-400 to-emerald-400 rounded-full"
                    initial={{ width: "6%" }}
                    animate={{
                      width: `${Math.max(8, Math.round((progressInfo.completed / Math.max(progressInfo.total, 1)) * 100))}%`
                    }}
                    transition={{ duration: 0.25 }}
                  />
                </div>
              </motion.div>
            )}

            {/* Generated Questions Review List (Live Popping Cards) */}
            {(generatedQuestions.length > 0 || isGenerating) && (
              <div className="space-y-3 pt-3 border-t border-gray-700/50">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                    <FiCheckCircle className="w-4 h-4" />
                    <span>
                      {isGenerating
                        ? `Streaming Questions Live (${generatedQuestions.length} popped so far...)`
                        : `${generatedQuestions.length} ${difficulty} Questions Generated`}
                    </span>
                  </div>
                  <span className="text-[11px] text-gray-400">Self-contained MCQs • Review or delete before adding</span>
                </div>

                <div className="max-h-72 overflow-y-auto space-y-3 pr-1">
                  <AnimatePresence initial={false}>
                    {generatedQuestions.map((q, qIdx) => {
                      const cat = getCategoryBadge(q.category_type);
                      return (
                        <motion.div
                          key={`${qIdx}-${q.question.slice(0, 24)}`}
                          initial={{ opacity: 0, scale: 0.8, y: 18 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.9 }}
                          transition={{ type: "spring", stiffness: 360, damping: 22 }}
                          className={`p-4 rounded-2xl border text-xs space-y-2.5 relative group ${
                            isDarkMode ? "bg-gray-800/80 border-gray-700/80" : "bg-slate-50 border-slate-200"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1.5 pr-6 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${cat.cls}`}>
                                  {cat.label}
                                </span>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                  isDarkMode ? "bg-amber-500/15 text-amber-300 border-amber-500/30" : "bg-amber-100 text-amber-800 border-amber-200"
                                }`}>
                                  {difficulty}
                                </span>
                              </div>
                              <div className={`font-bold flex items-start gap-1.5 ${isDarkMode ? "text-amber-300" : "text-amber-800"}`}>
                                <span className="shrink-0">Q{qIdx + 1}.</span>
                                <span>{q.question}</span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteGeneratedQuestion(qIdx)}
                              className="text-gray-500 hover:text-red-500 p-1 rounded-lg transition-colors"
                              title="Remove question"
                            >
                              <FiTrash2 className="w-4 h-4" />
                            </button>
                          </div>

                          {q.question_image && (
                            <div className="pl-3">
                              <img
                                src={q.question_image}
                                alt={`Question ${qIdx + 1} figure`}
                                className="max-h-36 rounded-xl border border-amber-400/30 object-contain bg-black/20"
                              />
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-3 text-[11px]">
                            {q.options.map((opt, oIdx) => (
                              <div
                                key={oIdx}
                                className={`p-2 rounded-lg border ${q.correct_option === oIdx
                                  ? isDarkMode
                                    ? "border-emerald-500/70 bg-emerald-500/10 text-emerald-300 font-semibold"
                                    : "border-emerald-400 bg-emerald-50 text-emerald-800 font-semibold"
                                  : isDarkMode
                                    ? "border-gray-700/50 text-gray-300"
                                    : "border-slate-200 bg-white text-slate-700"
                                  }`}
                              >
                                <span className="font-bold mr-1.5">{String.fromCharCode(65 + oIdx)}.</span>
                                <span>{opt}</span>
                                {q.correct_option === oIdx && (
                                  <span className={`ml-1.5 text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                    isDarkMode ? "bg-emerald-500/20 text-emerald-400" : "bg-emerald-100 text-emerald-700"
                                  }`}>
                                    Correct
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>

                          {q.explanation && (
                            <p className={`text-[11px] pl-3 italic border-l-2 border-amber-400/40 ${isDarkMode ? "text-gray-400" : "text-slate-600"}`}>
                              {q.explanation}
                            </p>
                          )}
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                  <div ref={previewEndRef} />
                </div>
              </div>
            )}
          </div>

          {/* Footer Action Buttons */}
          <div className={`flex flex-wrap items-center justify-end gap-3 p-6 border-t ${
            isDarkMode ? "border-gray-700/50 bg-gray-800/20" : "border-slate-200 bg-slate-50"
          }`}>
            <button
              type="button"
              onClick={onClose}
              className={`px-5 py-2.5 rounded-xl text-xs font-semibold transition-colors ${
                isDarkMode ? "text-gray-400 hover:text-white hover:bg-gray-800" : "text-slate-600 hover:text-slate-900 hover:bg-slate-200"
              }`}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={generatedQuestions.length === 0 || isGenerating}
              onClick={() => handleApplyQuestions("append")}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${generatedQuestions.length > 0 && !isGenerating
                ? isDarkMode
                  ? "border-amber-400/50 text-amber-400 hover:bg-amber-400/10 active:scale-95"
                  : "border-amber-400 text-amber-700 hover:bg-amber-50 active:scale-95"
                : isDarkMode ? "border-gray-700 text-gray-600 cursor-not-allowed" : "border-slate-200 text-slate-400 cursor-not-allowed"
                }`}
            >
              <FiPlus className="w-4 h-4" />
              <span>Append to Test (+{generatedQuestions.length})</span>
            </button>
            <button
              type="button"
              disabled={generatedQuestions.length === 0 || isGenerating}
              onClick={() => handleApplyQuestions("replace")}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-1.5 ${generatedQuestions.length > 0 && !isGenerating
                ? "bg-amber-400 text-black hover:bg-amber-300 shadow-amber-400/20 active:scale-95"
                : isDarkMode ? "bg-gray-700 text-gray-500 cursor-not-allowed" : "bg-slate-200 text-slate-400 cursor-not-allowed"
                }`}
            >
              <FiCheckCircle className="w-4 h-4" />
              <span>Replace All Questions ({generatedQuestions.length})</span>
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default AIGeneratorModal;
