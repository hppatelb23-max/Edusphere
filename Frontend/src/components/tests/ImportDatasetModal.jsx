import React, { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  FiX,
  FiUploadCloud,
  FiFileText,
  FiDownload,
  FiCheckCircle,
  FiPlus,
  FiRefreshCw,
  FiZap,
  FiTrash2
} from "react-icons/fi";
import { toast } from "react-toastify";
import {
  parseDatasetFileOrText,
  filterAndLimitDatasetQuestions,
  flattenDatasetToAnalyzableText,
  downloadSampleCSV,
  downloadSampleJSON
} from "../../utils/datasetParser";
import {
  extractDocumentText,
  generateQuestionsFromNotes,
  clampQuestionCount,
  normalizeDifficultyLevel
} from "../../utils/aiQuestionGenerator";

const ImportDatasetModal = ({
  isOpen,
  onClose,
  onImportQuestions,
  isDarkMode,
  initialDifficulty = "Intermediate"
}) => {
  const [activeTab, setActiveTab] = useState("upload"); // "upload" | "paste"
  const [pasteContent, setPasteContent] = useState("");
  const [fileName, setFileName] = useState("");
  const [difficulty, setDifficulty] = useState(normalizeDifficultyLevel(initialDifficulty));
  const [countInput, setCountInput] = useState("10");
  const [parsedQuestions, setParsedQuestions] = useState([]);
  const [rawExtractedText, setRawExtractedText] = useState("");
  const [rawExtractedImages, setRawExtractedImages] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressInfo, setProgressInfo] = useState(null);

  const fileInputRef = useRef(null);
  const previewEndRef = useRef(null);

  useEffect(() => {
    if (isOpen && initialDifficulty) {
      setDifficulty(normalizeDifficultyLevel(initialDifficulty));
    }
  }, [isOpen, initialDifficulty]);

  useEffect(() => {
    if (isProcessing && previewEndRef.current) {
      previewEndRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [parsedQuestions.length, isProcessing]);

  if (!isOpen) return null;

  const targetCount = clampQuestionCount(countInput, 10);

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
    setCountInput(num > 100 ? "100" : String(num));
  };

  const handleCountBlur = () => {
    setCountInput(String(clampQuestionCount(countInput, 10)));
  };

  const streamQuestionsWithPop = async (list, modeLabel = "Processing") => {
    setParsedQuestions([]);
    const total = list.length;
    const delay = total > 40 ? 20 : total > 15 ? 40 : 65;
    for (let i = 0; i < total; i++) {
      setParsedQuestions((prev) => [...prev, list[i]]);
      setProgressInfo({
        label: `${modeLabel} — Popping Question ${i + 1} of ${total}...`,
        completed: i + 1,
        total
      });
      if (i < total - 1) {
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  };

  const analyzeAndPopFromContent = async (textContent, images = [], labelName = "Dataset") => {
    const clamped = clampQuestionCount(countInput, 10);
    setCountInput(String(clamped));
    setParsedQuestions([]);
    setProgressInfo({
      label: `Analyzing theory, numericals & ${images.length} image(s) from ${labelName} at ${difficulty} level...`,
      completed: 0,
      total: clamped
    });

    const questions = await generateQuestionsFromNotes(textContent, {
      topic: labelName.replace(/\.[^.]+$/, "") || "Dataset Assessment",
      difficulty,
      count: clamped,
      images,
      onProgress: (info) => setProgressInfo(info),
      onQuestionPop: (q, done, total) => {
        setParsedQuestions((prev) => [...prev, q]);
        setProgressInfo({
          label: `Popping ${difficulty} Question ${done} of ${total}...`,
          completed: done,
          total
        });
      }
    });

    if (!questions || questions.length === 0) {
      toast.error("Could not extract or generate valid questions from the uploaded content.");
    } else {
      setParsedQuestions(questions);
      toast.success(`Generated ${questions.length} ${difficulty}-level questions from ${labelName}!`);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setIsProcessing(true);
    setParsedQuestions([]);

    try {
      const ext = "." + file.name.split(".").pop().toLowerCase();

      if (![".xlsx", ".xls", ".csv", ".tsv", ".json"].includes(ext)) {
        toast.error("Import Dataset supports Excel (.xlsx, .xls, .csv, .tsv) and JSON (.json) files only. For PDF/Word, use AI from Notes.");
        return;
      }

      let text = "";
      if (ext === ".xlsx" || ext === ".xls") {
        setProgressInfo({
          label: `Reading Excel workbook ${file.name}...`,
          completed: 0,
          total: targetCount
        });
        const excelRes = await extractDocumentText(file);
        text = excelRes?.text || "";
      } else {
        text = await file.text();
      }

      setRawExtractedText(text);
      setRawExtractedImages([]);

      const structuredQuestions = parseDatasetFileOrText(text);
      if (structuredQuestions.length > 0) {
        const selected = filterAndLimitDatasetQuestions(structuredQuestions, difficulty, targetCount);
        await streamQuestionsWithPop(selected, `Importing ${difficulty} Dataset`);
        toast.success(`Loaded ${selected.length} ${difficulty}-level questions from ${file.name}!`);
      } else {
        // Non-MCQ Excel/JSON dataset (facts/formulas/numericals) -> analyze and generate questions cleanly
        const flattened = flattenDatasetToAnalyzableText(text);
        if (!flattened || flattened.trim().length < 15) {
          toast.error("Dataset appears empty or unreadable.");
        } else {
          await analyzeAndPopFromContent(flattened, [], file.name);
        }
      }
    } catch (err) {
      console.error("Error processing dataset file:", err);
      toast.error("Error processing file: " + err.message);
    } finally {
      setIsProcessing(false);
      setProgressInfo(null);
    }
  };

  const handleParsePastedText = async (forceAiAnalyze = false) => {
    if (!pasteContent.trim()) {
      toast.warn("Please paste your CSV, TSV, JSON, or study notes first.");
      return;
    }
    setIsProcessing(true);
    setParsedQuestions([]);
    try {
      const structured = !forceAiAnalyze ? parseDatasetFileOrText(pasteContent) : [];
      if (structured.length > 0) {
        const selected = filterAndLimitDatasetQuestions(structured, difficulty, targetCount);
        await streamQuestionsWithPop(selected, `Parsing ${difficulty} Dataset`);
        toast.success(`Parsed ${selected.length} questions successfully!`);
      } else {
        const flattened = flattenDatasetToAnalyzableText(pasteContent);
        await analyzeAndPopFromContent(flattened, [], "Pasted Dataset");
      }
    } catch (err) {
      toast.error("Parsing/generation error: " + err.message);
    } finally {
      setIsProcessing(false);
      setProgressInfo(null);
    }
  };

  const handleReAnalyzeWithLevel = async () => {
    const sourceText = activeTab === "paste" ? pasteContent : rawExtractedText;
    if (!sourceText && rawExtractedImages.length === 0) {
      toast.warn("Please upload a file or paste content first.");
      return;
    }
    setIsProcessing(true);
    try {
      const structured = parseDatasetFileOrText(sourceText);
      if (structured.length > 0 && rawExtractedImages.length === 0) {
        const selected = filterAndLimitDatasetQuestions(structured, difficulty, targetCount);
        await streamQuestionsWithPop(selected, `Calibrating ${difficulty} Dataset`);
      } else {
        const flattened = flattenDatasetToAnalyzableText(sourceText);
        await analyzeAndPopFromContent(flattened, rawExtractedImages, fileName || "Uploaded Content");
      }
    } catch (err) {
      toast.error("Analysis error: " + err.message);
    } finally {
      setIsProcessing(false);
      setProgressInfo(null);
    }
  };

  const handleRemovePreviewQuestion = (idx) => {
    setParsedQuestions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleImport = (mode) => {
    if (parsedQuestions.length === 0) {
      toast.warn("No questions to import.");
      return;
    }
    onImportQuestions(parsedQuestions, mode);
    onClose();
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm overflow-y-auto">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className={`w-full max-w-4xl max-h-[90vh] flex flex-col rounded-3xl shadow-2xl border overflow-hidden ${isDarkMode ? "bg-gray-900 border-gray-700 text-white" : "bg-white border-amber-200 text-gray-900"
            }`}
        >
          {/* Header */}
          <div className={`flex items-center justify-between p-6 border-b bg-gradient-to-r from-amber-500/10 to-transparent ${isDarkMode ? "border-gray-700/50" : "border-slate-200"
            }`}>
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-amber-400 text-black shadow-md shadow-amber-400/20">
                <FiUploadCloud className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-xl font-black">Import Dataset (Excel &amp; JSON)</h2>
                <p className={`text-xs mt-0.5 ${isDarkMode ? "text-gray-400" : "text-slate-600"}`}>
                  Upload Excel (.xlsx, .xls, .csv, .tsv) or JSON (.json) datasets (1–100 questions, Beginner to Advanced)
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
            {/* Download Sample Templates Banner */}
            <div className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${isDarkMode ? "border-amber-500/30 bg-amber-500/5" : "border-amber-200 bg-amber-50/70"
              }`}>
              <div className="flex items-center gap-2.5 text-xs">
                <FiFileText className={`w-4 h-4 shrink-0 ${isDarkMode ? "text-amber-400" : "text-amber-700"}`} />
                <span className={isDarkMode ? "text-gray-300" : "text-slate-700"}>
                  Download sample templates or upload your Excel (.xlsx / .csv) or JSON dataset:
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={downloadSampleCSV}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-400 text-black hover:bg-amber-300 flex items-center gap-1.5 transition-all shadow-sm"
                >
                  <FiDownload className="w-3.5 h-3.5" />
                  <span>Sample CSV</span>
                </button>
                <button
                  type="button"
                  onClick={downloadSampleJSON}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border hover:bg-amber-400/10 flex items-center gap-1.5 transition-all ${isDarkMode ? "border-amber-400/50 text-amber-400" : "border-amber-400 text-amber-800 bg-white"
                    }`}
                >
                  <FiDownload className="w-3.5 h-3.5" />
                  <span>Sample JSON</span>
                </button>
              </div>
            </div>

            {/* Target Question Count (1-100 typable) + Difficulty Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                  {[5, 10, 25, 50, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCountInput(String(preset))}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${targetCount === preset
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
                {(rawExtractedText || rawExtractedImages.length > 0) && (
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={handleReAnalyzeWithLevel}
                    className="mt-1.5 text-[11px] font-bold text-amber-500 hover:underline flex items-center gap-1"
                  >
                    <FiRefreshCw className={`w-3 h-3 ${isProcessing ? "animate-spin" : ""}`} />
                    <span>Apply {difficulty} / {targetCount} limit to loaded content</span>
                  </button>
                )}
              </div>
            </div>

            {/* Navigation Tabs */}
            <div className={`flex gap-2 border-b pb-2 ${isDarkMode ? "border-gray-700/50" : "border-slate-200"}`}>
              <button
                type="button"
                onClick={() => setActiveTab("upload")}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${activeTab === "upload"
                  ? "bg-amber-400 text-black shadow-md shadow-amber-400/20"
                  : isDarkMode ? "text-gray-400 hover:text-white hover:bg-gray-800" : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  }`}
              >
                📁 Upload Excel / JSON File
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("paste")}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${activeTab === "paste"
                  ? "bg-amber-400 text-black shadow-md shadow-amber-400/20"
                  : isDarkMode ? "text-gray-400 hover:text-white hover:bg-gray-800" : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  }`}
              >
                📋 Paste CSV / JSON Text
              </button>
            </div>

            {/* Tab 1: Upload File */}
            {activeTab === "upload" && (
              <div
                onClick={() => !isProcessing && fileInputRef.current?.click()}
                className={`border-2 border-dashed hover:border-amber-400/80 rounded-2xl p-8 text-center cursor-pointer transition-all hover:bg-amber-400/5 group ${isDarkMode ? "border-gray-600 bg-gray-800/30" : "border-slate-300 bg-slate-50"
                  }`}
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  accept=".xlsx,.xls,.csv,.tsv,.json"
                  className="hidden"
                />
                <FiUploadCloud className={`w-12 h-12 group-hover:text-amber-500 mx-auto mb-3 transition-colors ${isDarkMode ? "text-gray-400" : "text-slate-400"}`} />
                <p className={`text-sm font-bold ${isDarkMode ? "text-gray-200" : "text-slate-800"}`}>
                  {fileName ? `Selected: ${fileName}` : "Click to upload Excel or JSON dataset"}
                </p>
                <p className={`text-xs mt-1 ${isDarkMode ? "text-gray-400" : "text-slate-500"}`}>
                  Supported: <strong>.XLSX</strong>, <strong>.XLS</strong>, <strong>.CSV</strong>, <strong>.TSV</strong>, <strong>.JSON</strong>
                </p>
              </div>
            )}

            {/* Tab 2: Paste Raw Data */}
            {activeTab === "paste" && (
              <div className="space-y-3">
                <textarea
                  rows="6"
                  placeholder="Paste Excel/CSV rows (question,optionA..D,correct_option,explanation) or JSON array here..."
                  value={pasteContent}
                  onChange={(e) => setPasteContent(e.target.value)}
                  className={`w-full p-4 rounded-xl text-xs font-mono border focus:outline-none transition-all ${isDarkMode
                    ? "bg-gray-800/90 border-gray-700 text-gray-200 focus:border-amber-400"
                    : "bg-gray-50 border-gray-300 text-gray-900 focus:border-amber-500"
                    }`}
                />
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => handleParsePastedText(false)}
                    disabled={isProcessing}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-400 text-black hover:bg-amber-300 transition-all flex items-center gap-1.5"
                  >
                    <FiRefreshCw className={`w-3.5 h-3.5 ${isProcessing ? "animate-spin" : ""}`} />
                    <span>Analyze / Parse Dataset ({targetCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleParsePastedText(true)}
                    disabled={isProcessing}
                    className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${isDarkMode
                      ? "border-amber-400/40 text-amber-300 hover:bg-amber-400/10"
                      : "border-amber-400 text-amber-800 hover:bg-amber-50"
                      }`}
                  >
                    <FiZap className="w-3.5 h-3.5" />
                    <span>AI Generate {difficulty} MCQs</span>
                  </button>
                </div>
              </div>
            )}

            {/* Live Progress Bar While Processing / Popping */}
            {isProcessing && progressInfo && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                className={`p-4 rounded-2xl border space-y-2 ${isDarkMode ? "bg-amber-500/10 border-amber-400/30" : "bg-amber-50 border-amber-300"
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
                    initial={{ width: "8%" }}
                    animate={{
                      width: `${Math.max(8, Math.round((progressInfo.completed / Math.max(progressInfo.total, 1)) * 100))}%`
                    }}
                    transition={{ duration: 0.2 }}
                  />
                </div>
              </motion.div>
            )}

            {/* Parsed / Generated Results Preview with Popping Animation */}
            {(parsedQuestions.length > 0 || isProcessing) && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                    <FiCheckCircle className="w-4 h-4" />
                    <span>
                      {isProcessing
                        ? `Popping Questions Live (${parsedQuestions.length} loaded...)`
                        : `${parsedQuestions.length} ${difficulty} Questions Ready for Import`}
                    </span>
                  </div>
                  <span className="text-[11px] text-gray-400">Review or remove questions below</span>
                </div>

                <div className={`max-h-64 overflow-y-auto space-y-2.5 pr-1 border rounded-2xl p-3 ${isDarkMode ? "border-gray-700/50 bg-gray-800/30" : "border-slate-200 bg-slate-50"
                  }`}>
                  <AnimatePresence initial={false}>
                    {parsedQuestions.map((q, idx) => (
                      <motion.div
                        key={`${idx}-${q.question.slice(0, 20)}`}
                        initial={{ opacity: 0, scale: 0.82, y: 14 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        transition={{ type: "spring", stiffness: 360, damping: 22 }}
                        className={`p-3 rounded-xl border text-xs space-y-1.5 ${isDarkMode ? "bg-gray-800/80 border-gray-700/60" : "bg-white border-slate-200"
                          }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className={`font-bold flex items-start gap-1.5 ${isDarkMode ? "text-amber-300" : "text-amber-800"}`}>
                            <span className="shrink-0">Q{idx + 1}.</span>
                            <span>{q.question}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemovePreviewQuestion(idx)}
                            className="text-gray-500 hover:text-red-500 p-1 rounded"
                            title="Remove question"
                          >
                            <FiTrash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {q.question_image && (
                          <div className="pl-4">
                            <img
                              src={q.question_image}
                              alt={`Question ${idx + 1} diagram`}
                              className="max-h-28 rounded-lg border border-amber-400/30 object-contain"
                            />
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-1.5 pl-4 text-[11px]">
                          {q.options.map((opt, oIdx) => (
                            <div
                              key={oIdx}
                              className={`p-1.5 rounded-lg border ${q.correct_option === oIdx
                                ? isDarkMode
                                  ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-300 font-semibold"
                                  : "border-emerald-400 bg-emerald-50 text-emerald-800 font-semibold"
                                : isDarkMode
                                  ? "border-gray-700/40 text-gray-400"
                                  : "border-slate-200 bg-slate-50 text-slate-700"
                                }`}
                            >
                              <span className="font-bold mr-1">{String.fromCharCode(65 + oIdx)}.</span>
                              <span>{opt}</span>
                              {q.correct_option === oIdx && <span className={`ml-1 text-[10px] ${isDarkMode ? "text-emerald-400" : "text-emerald-700"}`}>✓</span>}
                            </div>
                          ))}
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                  <div ref={previewEndRef} />
                </div>
              </div>
            )}
          </div>

          {/* Footer Action Buttons */}
          <div className={`flex flex-wrap items-center justify-end gap-3 p-6 border-t ${isDarkMode ? "border-gray-700/50 bg-gray-800/20" : "border-slate-200 bg-slate-50"
            }`}>
            <button
              type="button"
              onClick={onClose}
              className={`px-5 py-2.5 rounded-xl text-xs font-semibold transition-colors ${isDarkMode ? "text-gray-400 hover:text-white hover:bg-gray-800" : "text-slate-600 hover:text-slate-900 hover:bg-slate-200"
                }`}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={parsedQuestions.length === 0 || isProcessing}
              onClick={() => handleImport("append")}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${parsedQuestions.length > 0 && !isProcessing
                ? isDarkMode
                  ? "border-amber-400/50 text-amber-400 hover:bg-amber-400/10 active:scale-95"
                  : "border-amber-400 text-amber-700 hover:bg-amber-50 active:scale-95"
                : isDarkMode ? "border-gray-700 text-gray-600 cursor-not-allowed" : "border-slate-200 text-slate-400 cursor-not-allowed"
                }`}
            >
              <FiPlus className="w-4 h-4" />
              <span>Append to Bank (+{parsedQuestions.length})</span>
            </button>
            <button
              type="button"
              disabled={parsedQuestions.length === 0 || isProcessing}
              onClick={() => handleImport("replace")}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-1.5 ${parsedQuestions.length > 0 && !isProcessing
                ? "bg-amber-400 text-black hover:bg-amber-300 shadow-amber-400/20 active:scale-95"
                : isDarkMode ? "bg-gray-700 text-gray-500 cursor-not-allowed" : "bg-slate-200 text-slate-400 cursor-not-allowed"
                }`}
            >
              <FiCheckCircle className="w-4 h-4" />
              <span>Replace All Questions ({parsedQuestions.length})</span>
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default ImportDatasetModal;
