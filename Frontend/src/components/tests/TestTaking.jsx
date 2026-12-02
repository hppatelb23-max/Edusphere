import React, { useState, useEffect, useRef, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  FiClock,
  FiShield,
  FiAlertTriangle,
  FiCheckCircle,
  FiXCircle,
  FiFlag,
  FiChevronLeft,
  FiChevronRight,
  FiLock,
  FiRefreshCw,
  FiEye,
  FiArrowLeft,
  FiAward,
  FiHelpCircle,
  FiCamera,
  FiVideo,
  FiMonitor,
  FiSun,
  FiX,
  FiSmartphone,
  FiPlay,
  FiMaximize2,
  FiZoomIn,
  FiMic,
  FiMicOff
} from "react-icons/fi";
import { toast } from "react-toastify";
import { useWallet } from "../../context/WalletProvider";
import { useThemeStore } from "../../store/themeStore";
import { fetchTestById, submitTestAnswers, fetchMySubmissions } from "../../utils/testsApi";
import { saveProctorRecording } from "../../utils/proctorRecordingDB";
import { API_BASE_URL } from "../../utils/api";
import { gradeTestSubmissionLocally, saveSubmissionLocally } from "../../utils/dummyTests";
import ImageZoomModal from "./ImageZoomModal";

const TestTaking = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { walletAddress, walletConnected, connectWallet } = useWallet();
  const isDarkMode = useThemeStore((state) => state.isDarkMode);

  // Role check
  const userRole = localStorage.getItem("role") || "student";
  const isEducator = userRole === "educator";

  // States
  const [test, setTest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState("instructions"); // 'instructions' | 'camera' | 'test' | 'results'
  const [questions, setQuestions] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState({}); // { [question_id]: option_index }
  const [flaggedQuestions, setFlaggedQuestions] = useState({}); // { [question_id]: boolean }
  const [timeLeft, setTimeLeft] = useState(0); // in seconds
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showPassCoinPopup, setShowPassCoinPopup] = useState(false);
  const [showCheatingWarning, setShowCheatingWarning] = useState(false);
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [zoomImage, setZoomImage] = useState(null); // { src, alt } for zoom modal
  const [alreadyAttemptedScheduled, setAlreadyAttemptedScheduled] = useState(false);

  // ── Camera & Audio Proctoring State ──────────────────────────────
  const [recordWithAudio, setRecordWithAudio] = useState(true);
  const [cameraPermission, setCameraPermission] = useState("idle"); // 'idle'|'requesting'|'granted'|'denied'
  const [audioPermission, setAudioPermission] = useState("idle");   // 'idle'|'granted'|'denied'|'disabled'
  const [audioLevel, setAudioLevel] = useState(0);                  // 0-100 live mic check during setup
  const [cameraStream, setCameraStream] = useState(null);
  const [brightness, setBrightness] = useState(255);       // 0-255
  const [isCheating, setIsCheating] = useState(false);     // true = red dot (too dark), false = green dot (proper light)
  const [cheatReason, setCheatReason] = useState("");
  const [showCamWidget, setShowCamWidget] = useState(false); // mini widget during test

  const videoRef = useRef(null);           // camera preview <video>
  const widgetVideoRef = useRef(null);     // small widget <video> during test
  const canvasRef = useRef(null);          // hidden canvas for sampling
  const brightnessIntervalRef = useRef(null);
  const timerRef = useRef(null);

  // Video + Audio recording refs (stored for Educator review)
  const mediaRecorderRef = useRef(null);
  const recorderMimeTypeRef = useRef("video/webm");
  const recordedChunksRef = useRef([]);
  const proctorLogsRef = useRef([]);
  const lastWasCheatingRef = useRef(false);
  const selectedAnswersRef = useRef({});
  const timeLeftRef = useRef(timeLeft);
  const currentIndexRef = useRef(currentIndex);
  const isResumedSessionRef = useRef(false);
  const part1RecordingIdRef = useRef("");

  useEffect(() => {
    timeLeftRef.current = timeLeft;
  }, [timeLeft]);

  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  // Pause test and persist when tab closes or device shuts down
  const pauseTestOnExit = (overrideAnswers) => {
    if (phase !== "test") return;

    try {
      let savedLocalAnswers = {};
      try {
        const rawLocal = localStorage.getItem(`edusphere_test_answers_${id}`);
        if (rawLocal) savedLocal = JSON.parse(rawLocal) || {};
      } catch (e) {}

      let sessionAnswers = {};
      try {
        const rawSess = sessionStorage.getItem(`test_answers_${id}`);
        if (rawSess) sessionAnswers = JSON.parse(rawSess) || {};
      } catch (e) {}

      const liveAnswers = {
        ...savedLocalAnswers,
        ...sessionAnswers,
        ...selectedAnswers,
        ...(selectedAnswersRef.current || {}),
        ...(overrideAnswers || {})
      };

      const studentName =
        localStorage.getItem("username") ||
        localStorage.getItem("studentName") ||
        localStorage.getItem("name") ||
        (walletAddress ? localStorage.getItem(`student_name_${walletAddress.toLowerCase()}`) : "") ||
        "";

      // If recording chunks exist and we are in the initial session, persist Part 1 to IndexedDB
      if (!isResumedSessionRef.current && recordedChunksRef.current && recordedChunksRef.current.length > 0) {
        if (!part1RecordingIdRef.current) {
          part1RecordingIdRef.current = `rec_${test?._id || id}_${walletAddress ? walletAddress.slice(0, 8) : "stu"}_part1_${Date.now()}`;
        }
        try {
          const vBlob = new Blob(recordedChunksRef.current, { type: recorderMimeTypeRef.current || "video/webm" });
          saveProctorRecording(part1RecordingIdRef.current, vBlob, {
            test_id: test?._id || id,
            test_title: test?.title || "Assessment",
            student_wallet_id: walletAddress || "guest_student",
            has_audio: Boolean(cameraStream?.getAudioTracks().some((t) => t.enabled)),
            part: 1,
            part_label: "Part 1 (Before Tab Close / Shutdown)",
            created_at: new Date().toISOString()
          });
        } catch (recErr) {
          console.warn("Error saving Part 1 proctor recording:", recErr);
        }
      }

      const pausedRecord = {
        test_id: test?._id || id,
        test_title: test?.title || "Assessment",
        student_wallet_id: (walletAddress || "guest_student").toLowerCase(),
        student_name: studentName,
        timeLeft: timeLeftRef.current !== undefined ? timeLeftRef.current : timeLeft,
        selectedAnswers: liveAnswers,
        currentIndex: currentIndexRef.current !== undefined ? currentIndexRef.current : currentIndex,
        questions: questions || [],
        totalQuestions: (questions || []).length,
        paused_at: new Date().toISOString(),
        is_paused: true,
        part1_recording_id: part1RecordingIdRef.current || ""
      };

      localStorage.setItem("edusphere_active_paused_test", JSON.stringify(pausedRecord));
      if (walletAddress) {
        localStorage.setItem(`edusphere_paused_test_${walletAddress.toLowerCase()}`, JSON.stringify(pausedRecord));
        localStorage.setItem(`edusphere_test_answers_${id}_${walletAddress.toLowerCase()}`, JSON.stringify(liveAnswers));
      }
      if (studentName) {
        localStorage.setItem(`edusphere_paused_test_${studentName.toLowerCase()}`, JSON.stringify(pausedRecord));
        localStorage.setItem(`edusphere_test_answers_${id}_${studentName.toLowerCase()}`, JSON.stringify(liveAnswers));
      }
      localStorage.setItem(`edusphere_test_answers_${id}`, JSON.stringify(liveAnswers));
      window.dispatchEvent(new Event("edusphere_test_paused_change"));
    } catch (err) {
      console.warn("Pause test error:", err);
    }
  };

  // Keep paused state continuously synchronized during active test
  useEffect(() => {
    if (phase === "test" && timeLeft > 0) {
      pauseTestOnExit();
    }
  }, [timeLeft, phase, selectedAnswers, currentIndex]);

  // ── Lock Dashboard Navigation & Pause on Tab Close / Shutdown ──
  useEffect(() => {
    if (phase === "test") {
      // Prevent browser back navigation
      window.history.pushState(null, null, window.location.href);

      const handlePopState = () => {
        window.history.pushState(null, null, window.location.href);
        toast.warn("⚠️ You cannot go back to the dashboard! You must submit the test first.");
      };

      const handleBeforeUnload = (e) => {
        pauseTestOnExit();
        e.preventDefault();
        e.returnValue = "You have an active test. Your progress has been paused!";
        return e.returnValue;
      };

      const handlePageHide = () => {
        pauseTestOnExit();
      };

      window.addEventListener("popstate", handlePopState);
      window.addEventListener("beforeunload", handleBeforeUnload);
      window.addEventListener("pagehide", handlePageHide);

      return () => {
        window.removeEventListener("popstate", handlePopState);
        window.removeEventListener("beforeunload", handleBeforeUnload);
        window.removeEventListener("pagehide", handlePageHide);
      };
    }
  }, [phase, test, questions, walletAddress]);

  // Load test details
  const loadTest = async () => {
    setLoading(true);
    try {
      // Look up if this test has a saved paused record
      const studentName =
        localStorage.getItem("username") ||
        localStorage.getItem("studentName") ||
        localStorage.getItem("name") ||
        "";
      const keyWallet = walletAddress ? `edusphere_paused_test_${walletAddress.toLowerCase()}` : "";
      const keyName = studentName ? `edusphere_paused_test_${studentName.toLowerCase()}` : "";

      let pausedRecord = null;
      try {
        const rawActive = localStorage.getItem("edusphere_active_paused_test");
        const rawWallet = keyWallet ? localStorage.getItem(keyWallet) : null;
        const rawName = keyName ? localStorage.getItem(keyName) : null;

        const candidate = rawWallet
          ? JSON.parse(rawWallet)
          : rawName
          ? JSON.parse(rawName)
          : rawActive
          ? JSON.parse(rawActive)
          : null;

        if (
          candidate &&
          candidate.is_paused &&
          (String(candidate.test_id) === String(id) || !id || candidate.test_id === test?._id)
        ) {
          pausedRecord = candidate;
        }
      } catch (e) {}

      // If test was paused with saved questions, do not re-randomize
      const data = await fetchTestById(id, pausedRecord ? false : true, walletAddress, studentName);
      if (!data) {
        toast.error("Test not found");
        navigate("/tests");
        return;
      }

      // Enforce single-attempt limit for scheduled assessments
      if (!isEducator && data.test_type === "scheduled") {
        let alreadyDone = Boolean(data.already_attempted);
        if (!alreadyDone) {
          try {
            const subs = await fetchMySubmissions(walletAddress, studentName);
            alreadyDone = (subs || []).some(
              (sub) =>
                !sub.is_missed &&
                ((sub.test_id && String(sub.test_id) === String(data._id)) ||
                  (sub.test_title && data.title && sub.test_title.trim().toLowerCase() === data.title.trim().toLowerCase()))
            );
          } catch (e) {}
        }
        if (alreadyDone) {
          try {
            localStorage.removeItem("edusphere_active_paused_test");
            if (walletAddress) localStorage.removeItem(`edusphere_paused_test_${walletAddress.toLowerCase()}`);
            if (studentName) localStorage.removeItem(`edusphere_paused_test_${studentName.toLowerCase()}`);
          } catch (e) {}
          setTest(data);
          setAlreadyAttemptedScheduled(true);
          setLoading(false);
          return;
        }
      }

      // Check schedule window if test is scheduled
      if (data.test_type === "scheduled" && data.schedule_start && data.schedule_end) {
        const nowMs = Date.now();
        const startMs = new Date(data.schedule_start).getTime();
        const endMs = new Date(data.schedule_end).getTime();

        if (nowMs < startMs) {
          toast.warn(`🕒 This assessment is scheduled from ${new Date(data.schedule_start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} to ${new Date(data.schedule_end).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. It has not started yet.`);
          navigate("/tests");
          return;
        }

        if (nowMs > endMs) {
          toast.error(`❌ The scheduled window for this assessment ended at ${new Date(data.schedule_end).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. You can no longer take this test.`);
          navigate("/tests");
          return;
        }
      }

      if (pausedRecord && Array.isArray(pausedRecord.questions) && pausedRecord.questions.length > 0) {
        data.questions = pausedRecord.questions;
      }

      setTest(data);
      setQuestions(data.questions || []);

      const windowRemainingSecs = (data.test_type === "scheduled" && data.schedule_end)
        ? Math.max(0, Math.floor((new Date(data.schedule_end).getTime() - Date.now()) / 1000))
        : Infinity;

      // Retrieve any persisted answers from localStorage so answered MCQs are never lost
      let localSavedAnswers = {};
      try {
        const rawL = (walletAddress ? localStorage.getItem(`edusphere_test_answers_${id}_${walletAddress.toLowerCase()}`) : null) ||
                     (studentName ? localStorage.getItem(`edusphere_test_answers_${id}_${studentName.toLowerCase()}`) : null) ||
                     localStorage.getItem(`edusphere_test_answers_${id}`) ||
                     sessionStorage.getItem(`test_answers_${id}`);
        if (rawL) localSavedAnswers = JSON.parse(rawL) || {};
      } catch (e) {}

      if (pausedRecord) {
        if (pausedRecord.part1_recording_id) {
          part1RecordingIdRef.current = pausedRecord.part1_recording_id;
          isResumedSessionRef.current = true;
        }
        let restoredTime = typeof pausedRecord.timeLeft === "number" ? pausedRecord.timeLeft : (data.duration_minutes || 15) * 60;
        if (windowRemainingSecs !== Infinity) {
          restoredTime = Math.min(restoredTime, windowRemainingSecs);
        }
        setTimeLeft(restoredTime);
        const restoredAnswers = {
          ...localSavedAnswers,
          ...(pausedRecord.selectedAnswers || {})
        };
        setSelectedAnswers(restoredAnswers);
        selectedAnswersRef.current = restoredAnswers;
        setCurrentIndex(pausedRecord.currentIndex || 0);
        setPhase("camera");
        toast.info("⏸️ Test Resumed: Please verify your camera proctoring to continue your paused test.");
      } else {
        let initTime = (data.duration_minutes || 15) * 60;
        if (windowRemainingSecs !== Infinity) {
          initTime = Math.min(initTime, windowRemainingSecs);
        }
        setTimeLeft(initTime);
        if (Object.keys(localSavedAnswers).length > 0) {
          setSelectedAnswers(localSavedAnswers);
          selectedAnswersRef.current = localSavedAnswers;
        }
      }
    } catch (err) {
      console.error("Error loading test:", err);
      toast.error("Failed to load test details");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTest();
  }, [id]);

  // Anti-cheating: tab switch / window blur detection during active test
  const lastSwitchTimeRef = useRef(0);

  useEffect(() => {
    if (phase !== "test") return;

    const onScreenSwitch = () => {
      const now = Date.now();
      // Debounce window blur + visibility change to prevent double counting
      if (now - lastSwitchTimeRef.current < 1500) return;
      lastSwitchTimeRef.current = now;

      setTabSwitchCount((prev) => {
        const next = prev + 1;
        if (next > 3) {
          toast.error(
            "Security Violation: Screen changed more than 3 times! Submitting assessment automatically...",
            { autoClose: 4000 }
          );
          setShowCheatingWarning(false);
          setTimeout(() => {
            handleSubmitTest();
          }, 600);
        } else {
          setShowCheatingWarning(true);
        }
        return next;
      });
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        onScreenSwitch();
      }
    };

    const handleBlur = () => {
      onScreenSwitch();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleBlur);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleBlur);
    };
  }, [phase]);

  // Timer countdown (runs cleanly at 1000ms without resetting interval each tick)
  useEffect(() => {
    if (phase !== "test") return;

    timerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        // If scheduled assessment, auto-submit when the window deadline expires
        if (test && test.test_type === "scheduled" && test.schedule_end) {
          const endMs = new Date(test.schedule_end).getTime();
          if (Date.now() >= endMs) {
            clearInterval(timerRef.current);
            toast.info("The scheduled test window has ended! Submitting your answers automatically...");
            handleSubmitTest();
            return 0;
          }
        }

        if (prev <= 1) {
          clearInterval(timerRef.current);
          handleAutoSubmit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [phase, test]);

  // Format seconds in explicit reverse clocktime format: "19 min 59 sec" (or "1 hr 19 min 59 sec")
  const formatTime = (secs) => {
    const safeSecs = Math.max(0, Math.floor(Number(secs) || 0));
    const hrs = Math.floor(safeSecs / 3600);
    const mins = Math.floor((safeSecs % 3600) / 60);
    const remSecs = safeSecs % 60;
    const minStr = mins.toString().padStart(2, "0");
    const secStr = remSecs.toString().padStart(2, "0");
    if (hrs > 0) {
      return `${hrs} hr ${minStr} min ${secStr} sec`;
    }
    return `${minStr} min ${secStr} sec`;
  };

  // Anti-cheating handlers
  const handlePreventCopy = (e) => {
    e.preventDefault();
    toast.warning("Copying question text is prohibited to maintain test integrity.");
  };

  const handlePreventPaste = (e) => {
    e.preventDefault();
    toast.warning("Pasting is disabled during assessment.");
  };

  const handleContextMenu = (e) => {
    e.preventDefault();
    toast.info("Right-click context menu is disabled for security.");
  };

  // ── Camera: Attach stream to <video> elements when stream changes ─
  useEffect(() => {
    if (cameraStream) {
      if (videoRef.current) {
        videoRef.current.srcObject = cameraStream;
      }
      if (widgetVideoRef.current) {
        widgetVideoRef.current.srcObject = cameraStream;
      }
    }
  }, [cameraStream, phase, showCamWidget]);

  // ── Camera: Start MediaRecorder session when test begins ─────────
  useEffect(() => {
    if (phase !== "test" || !cameraStream) return;

    recordedChunksRef.current = [];
    proctorLogsRef.current = [];
    lastWasCheatingRef.current = false;

    if (typeof MediaRecorder !== "undefined") {
      try {
        const hasAudioTracks = cameraStream.getAudioTracks().length > 0;
        const preferredTypes = hasAudioTracks
          ? ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm", "video/mp4"]
          : ["video/webm;codecs=vp8", "video/webm", "video/mp4"];
        let mimeType = "";
        for (const candidate of preferredTypes) {
          if (MediaRecorder.isTypeSupported(candidate)) {
            mimeType = candidate;
            break;
          }
        }
        recorderMimeTypeRef.current = mimeType || "video/webm";

        const recorder = mimeType
          ? new MediaRecorder(cameraStream, { mimeType })
          : new MediaRecorder(cameraStream);
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            recordedChunksRef.current.push(e.data);
          }
        };
        recorder.start(1000); // chunk every second
        mediaRecorderRef.current = recorder;
      } catch (err) {
        console.warn("Failed to initialize MediaRecorder:", err);
      }
    }

    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch (e) { }
      }
    };
  }, [phase, cameraStream]);

  // ── Camera: Fast Live Proctoring & Cheat Analysis (runs every 300ms for INSTANT detection) ──
  useEffect(() => {
    if (!cameraStream || (phase !== "camera" && phase !== "test")) return;

    const analyseFrame = () => {
      const video = (phase === "camera" ? videoRef.current : widgetVideoRef.current);
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;

      canvas.width = 96;
      canvas.height = 72;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, 96, 72);
      const imgData = ctx.getImageData(0, 0, 96, 72);
      const data = imgData.data;
      const w = 96;
      const h = 72;

      let totalLum = 0;
      let count = 0;

      // 1. Overall brightness calculation
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        totalLum += lum;
        count++;
      }
      const avg = count > 0 ? totalLum / count : 128;
      const roundedBrightness = Math.round(avg);
      setBrightness(roundedBrightness);

      // Low brightness: area is too dark if average luminance < 65
      const lowBrightness = roundedBrightness < 65;

      // Pure Brightness Proctoring:
      // Red dot if in low brightness area (too dark); Green dot if in proper bright area
      // Pure Brightness Proctoring:
      // Turns RED dot immediately if student is in low brightness area; GREEN dot when proper light
      const isTooDark = lowBrightness;
      setIsCheating(isTooDark);

      if (isTooDark) {
        setCheatReason("Low Brightness Area Detected (Too Dark)");
      } else {
        setCheatReason("");
      }

      // Log violations into timeline when transition occurs
      if (isTooDark && !lastWasCheatingRef.current) {
        const testDuration = (test?.duration_minutes || 15) * 60;
        const elapsed = Math.max(0, testDuration - timeLeft);
        const mins = Math.floor(elapsed / 60);
        const secs = elapsed % 60;
        const timeStr = `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;

        proctorLogsRef.current.push({
          time: timeStr,
          reason: "Low Brightness Area (Too Dark)",
          alert: "red",
          timestamp: new Date().toISOString()
        });
      }
      lastWasCheatingRef.current = isTooDark;
    };

    // Fast 300ms polling for instant live green <-> red transitions
    brightnessIntervalRef.current = setInterval(analyseFrame, 300);
    return () => clearInterval(brightnessIntervalRef.current);
  }, [cameraStream, phase, test, timeLeft]);



  // ── Camera: Stop stream when results phase or on unmount ─────────
  useEffect(() => {
    if (phase === "results" && cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      setCameraStream(null);
    }
    return () => {
      if (cameraStream) {
        cameraStream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [phase]);

  // ── Live Microphone Audio Meter during Camera & Audio Setup ────────
  useEffect(() => {
    if (phase !== "camera" || !cameraStream || cameraStream.getAudioTracks().length === 0) {
      setAudioLevel(0);
      return;
    }

    let AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    let ctx = null;
    let intervalId = null;
    try {
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(cameraStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount);

      intervalId = setInterval(() => {
        analyser.getByteTimeDomainData(buffer);
        let peak = 0;
        for (let i = 0; i < buffer.length; i++) {
          const deviation = Math.abs(buffer[i] - 128);
          if (deviation > peak) peak = deviation;
        }
        setAudioLevel(Math.min(100, Math.round((peak / 64) * 100)));
      }, 150);
    } catch (e) {
      setAudioLevel(0);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
      if (ctx) {
        ctx.close().catch(() => {});
      }
      setAudioLevel(0);
    };
  }, [phase, cameraStream]);

  // ── Camera & Microphone: Request browser permissions ──────────────────
  const requestCamera = async (overrideAudioChoice = null) => {
    const wantsAudio = overrideAudioChoice !== null ? overrideAudioChoice : recordWithAudio;
    setCameraPermission("requesting");

    // Cleanly stop any previous stream before requesting updated permissions
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      setCameraStream(null);
    }

    try {
      const constraints = {
        video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 } },
        audio: wantsAudio ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : false
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const hasMic = stream.getAudioTracks().length > 0;
      setCameraStream(stream);
      setCameraPermission("granted");
      setAudioPermission(wantsAudio ? (hasMic ? "granted" : "denied") : "disabled");

      if (wantsAudio && hasMic) {
        toast.success("Camera & Microphone audio access granted!");
      } else if (wantsAudio && !hasMic) {
        toast.warn("Camera enabled, but no active microphone track was detected.");
      } else {
        toast.success("Camera access granted (Video Only mode).");
      }
    } catch (err) {
      console.warn("Camera/Microphone permission error:", err);
      // If mic hardware missing, try video-only fallback when audio was requested due to device missing
      if (wantsAudio && (err?.name === "NotFoundError" || err?.name === "OverconstrainedError")) {
        try {
          const videoOnlyStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 } },
            audio: false
          });
          setCameraStream(videoOnlyStream);
          setCameraPermission("granted");
          setAudioPermission("denied");
          setRecordWithAudio(false);
          toast.warn("No microphone found on this device. Proceeding with Camera Video Only.");
          return;
        } catch (fallbackErr) {
          console.warn("Fallback video-only failed:", fallbackErr);
        }
      }
      setCameraPermission("denied");
      setAudioPermission(wantsAudio ? "denied" : "disabled");
      toast.error(
        wantsAudio
          ? "Camera or Microphone permission denied. Please allow access in browser settings."
          : "Camera access denied. Camera proctoring is required to start the test."
      );
    }
  };

  // ── Camera: Confirm ready, move to test phase ─────────────────────
  const handleCameraReady = () => {
    if (cameraPermission !== "granted") {
      toast.error("Please grant camera access before starting.");
      return;
    }
    if ((!timeLeft || timeLeft <= 0) && test) {
      let initSecs = (test.duration_minutes || 15) * 60;
      if (test.test_type === "scheduled" && test.schedule_end) {
        const remWindow = Math.max(0, Math.floor((new Date(test.schedule_end).getTime() - Date.now()) / 1000));
        initSecs = Math.min(initSecs, remWindow);
      }
      setTimeLeft(initSecs);
    }
    setShowCamWidget(true);
    setPhase("test");
    toast.success("Proctoring active. Assessment started — Best of luck!");
  };

  // Start test → go to camera phase first
  const handleStartAssessment = () => {
    if (!walletConnected || !walletAddress) {
      toast.error("Please connect your MetaMask wallet before starting the assessment.");
      connectWallet();
      return;
    }
    setPhase("camera");
  };

  // Select an option for current question (stored by index, id, and question text for 100% reliability)
  const handleOptionSelect = (optionIndex) => {
    const currentQ = questions[currentIndex] || {};
    const qId = currentQ._id ? String(currentQ._id) : (currentQ.id ? String(currentQ.id) : "");
    const qText = (currentQ.question || "").trim();

    const next = {
      ...selectedAnswers,
      ...(selectedAnswersRef.current || {}),
      [currentIndex]: optionIndex,
      [String(currentIndex)]: optionIndex,
      ...(qId ? { [qId]: optionIndex } : {}),
      ...(qText ? { [qText]: optionIndex } : {}),
      ...(currentQ.question ? { [currentQ.question]: optionIndex } : "")
    };
    selectedAnswersRef.current = next;
    setSelectedAnswers(next);

    try {
      sessionStorage.setItem(`test_answers_${id}`, JSON.stringify(next));
      localStorage.setItem(`edusphere_test_answers_${id}`, JSON.stringify(next));
      if (walletAddress) {
        localStorage.setItem(`edusphere_test_answers_${id}_${walletAddress.toLowerCase()}`, JSON.stringify(next));
      }
      const sName = localStorage.getItem("username") || localStorage.getItem("studentName") || "";
      if (sName) {
        localStorage.setItem(`edusphere_test_answers_${id}_${sName.toLowerCase()}`, JSON.stringify(next));
      }
      pauseTestOnExit(next);
    } catch (e) {}
  };

  // Clear current question selection
  const handleClearSelection = () => {
    const currentQ = questions[currentIndex] || {};
    const qId = currentQ._id ? String(currentQ._id) : (currentQ.id ? String(currentQ.id) : "");
    const qText = (currentQ.question || "").trim();

    const copy = { ...selectedAnswers, ...(selectedAnswersRef.current || {}) };
    delete copy[currentIndex];
    delete copy[String(currentIndex)];
    if (qId) delete copy[qId];
    if (qText) delete copy[qText];
    if (currentQ.question) delete copy[currentQ.question];
    selectedAnswersRef.current = copy;
    setSelectedAnswers(copy);

    try {
      sessionStorage.setItem(`test_answers_${id}`, JSON.stringify(copy));
      localStorage.setItem(`edusphere_test_answers_${id}`, JSON.stringify(copy));
      if (walletAddress) {
        localStorage.setItem(`edusphere_test_answers_${id}_${walletAddress.toLowerCase()}`, JSON.stringify(copy));
      }
      const sName = localStorage.getItem("username") || localStorage.getItem("studentName") || "";
      if (sName) {
        localStorage.setItem(`edusphere_test_answers_${id}_${sName.toLowerCase()}`, JSON.stringify(copy));
      }
      pauseTestOnExit(copy);
    } catch (e) {}
  };

  // Toggle flag for review
  const handleToggleFlag = () => {
    const currentQ = questions[currentIndex] || {};
    const qId = currentQ._id ? String(currentQ._id) : (currentQ.id ? String(currentQ.id) : "");
    const qText = (currentQ.question || "").trim();
    const flagKey = currentIndex;

    setFlaggedQuestions((prev) => {
      const currentFlag = Boolean(
        prev[flagKey] ||
        prev[String(flagKey)] ||
        (qId && prev[qId]) ||
        (qText && prev[qText])
      );
      const nextFlag = !currentFlag;
      return {
        ...prev,
        [flagKey]: nextFlag,
        [String(flagKey)]: nextFlag,
        ...(qId ? { [qId]: nextFlag } : {}),
        ...(qText ? { [qText]: nextFlag } : {})
      };
    });
  };

  // Navigation
  const handleNext = () => {
    if (currentIndex < questions.length - 1) {
      setCurrentIndex((prev) => prev + 1);
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) {
      setCurrentIndex((prev) => prev - 1);
    }
  };

  // Auto-submit when time expires
  const handleAutoSubmit = () => {
    toast.info("Time is up! Submitting your answers automatically...");
    handleSubmitTest();
  };

  // Submit test
  const handleSubmitTest = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setShowSubmitConfirm(false);

    try {
      // 1. Stop recorder and await final flush of video + audio chunks
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          const prevOnStop = rec.onstop;
          rec.onstop = (ev) => {
            if (typeof prevOnStop === "function") prevOnStop(ev);
            finish();
          };
          try {
            rec.requestData?.();
            rec.stop();
          } catch (e) {
            console.warn("Error stopping recorder:", e);
            finish();
          }
          setTimeout(finish, 1200);
        });
      }

      // 2. Save video + audio recording to IndexedDB (accessible only by educators)
      let recordingId = "";
      let part2Id = "";
      const hasAudioTrack = Boolean(cameraStream?.getAudioTracks().some((t) => t.enabled));
      if (recordedChunksRef.current && recordedChunksRef.current.length > 0) {
        try {
          const videoBlob = new Blob(recordedChunksRef.current, {
            type: recorderMimeTypeRef.current || "video/webm"
          });
          if (isResumedSessionRef.current && part1RecordingIdRef.current) {
            part2Id = `rec_${test._id}_${walletAddress ? walletAddress.slice(0, 8) : "stu"}_part2_${Date.now()}`;
            recordingId = part2Id;
            await saveProctorRecording(part2Id, videoBlob, {
              test_id: test._id,
              test_title: test.title,
              student_wallet_id: walletAddress || "guest_student",
              has_audio: hasAudioTrack,
              part: 2,
              part_label: "Part 2 (After Resumption / Final)",
              logs: proctorLogsRef.current || [],
              violations_count: proctorLogsRef.current.length,
              duration_seconds: (test.duration_minutes || 15) * 60 - timeLeft
            });
          } else {
            recordingId = `rec_${test._id}_${walletAddress ? walletAddress.slice(0, 8) : "stu"}_${Date.now()}`;
            await saveProctorRecording(recordingId, videoBlob, {
              test_id: test._id,
              test_title: test.title,
              student_wallet_id: walletAddress || "guest_student",
              has_audio: hasAudioTrack,
              part: 1,
              part_label: hasAudioTrack ? "Complete Proctoring Recording (Video + Audio)" : "Complete Proctoring Recording (Video)",
              logs: proctorLogsRef.current || [],
              violations_count: proctorLogsRef.current.length,
              duration_seconds: (test.duration_minutes || 15) * 60 - timeLeft
            });
          }
        } catch (err) {
          console.warn("Failed to persist proctor recording:", err);
        }
      }

      let sessionAnswers = {};
      try {
        const rawSess = sessionStorage.getItem(`test_answers_${id}`);
        if (rawSess) sessionAnswers = JSON.parse(rawSess) || {};
      } catch (e) {}

      const liveAnswers = {
        ...sessionAnswers,
        ...selectedAnswers,
        ...(selectedAnswersRef.current || {})
      };

      const answersPayload = questions.map((q, idx) => {
        const qId = q._id ? String(q._id) : (q.id ? String(q.id) : "");
        const qText = (q.question || "").trim();

        let selected = -1;
        if (liveAnswers[idx] !== undefined && liveAnswers[idx] !== null) {
          selected = Number(liveAnswers[idx]);
        } else if (liveAnswers[String(idx)] !== undefined && liveAnswers[String(idx)] !== null) {
          selected = Number(liveAnswers[String(idx)]);
        } else if (qId && liveAnswers[qId] !== undefined && liveAnswers[qId] !== null) {
          selected = Number(liveAnswers[qId]);
        } else if (qText && liveAnswers[qText] !== undefined && liveAnswers[qText] !== null) {
          selected = Number(liveAnswers[qText]);
        } else if (q.question && liveAnswers[q.question] !== undefined && liveAnswers[q.question] !== null) {
          selected = Number(liveAnswers[q.question]);
        }

        // Final fallback: look through all keys
        if (selected === -1) {
          for (const [k, v] of Object.entries(liveAnswers)) {
            if (
              String(k) === String(idx) ||
              (qId && String(k) === qId) ||
              (qText && String(k).trim().toLowerCase() === qText.toLowerCase())
            ) {
              selected = Number(v);
              break;
            }
          }
        }

        const optionsList = Array.isArray(q.options) ? q.options : [];
        const selectedText = (selected >= 0 && optionsList[selected]) ? String(optionsList[selected]) : "";

        return {
          question_id: q._id || q.question || `q_${idx}`,
          question: q.question || "",
          question_image: q.question_image || "",
          options: optionsList,
          option_images: q.option_images || [],
          selected_option: selected,
          selected_option_text: selectedText,
          question_index: idx
        };
      });

      const studentName =
        localStorage.getItem("username") ||
        localStorage.getItem("studentName") ||
        localStorage.getItem("name") ||
        (walletAddress ? localStorage.getItem(`student_name_${walletAddress.toLowerCase()}`) : "") ||
        "";
      const res = await submitTestAnswers({
        test_id: test._id,
        student_wallet_id: walletAddress || "guest_student",
        student_name: studentName,
        answers: answersPayload,
        recording_id: recordingId || part2Id || part1RecordingIdRef.current || "",
        recording_id_part1: part1RecordingIdRef.current || "",
        recording_id_part2: part2Id || (isResumedSessionRef.current ? recordingId : ""),
        has_interruption: Boolean(part1RecordingIdRef.current),
        proctor_logs: proctorLogsRef.current || []
      });

      if (res.success && res.result) {
        // Clear paused state from storage upon successful test submission
        try {
          localStorage.removeItem("edusphere_active_paused_test");
          if (walletAddress) {
            localStorage.removeItem(`edusphere_paused_test_${walletAddress.toLowerCase()}`);
          }
          const sName =
            localStorage.getItem("username") ||
            localStorage.getItem("studentName") ||
            localStorage.getItem("name") ||
            "";
          if (sName) {
            localStorage.removeItem(`edusphere_paused_test_${sName.toLowerCase()}`);
          }
          sessionStorage.removeItem(`test_answers_${id}`);
          sessionStorage.removeItem(`test_answers_${test?._id}`);
          window.dispatchEvent(new Event("edusphere_test_paused_change"));
        } catch (e) {}

        setTestResult(res.result);
        setPhase("results");
        if (res.result.passed) {
          try {
            const currentCoins = Number(localStorage.getItem("student_coins") || 500);
            localStorage.setItem("student_coins", String(currentCoins + 50));
          } catch (e) {}
          setShowPassCoinPopup(true);
          toast.success("🎉 Congratulations! You have won 50 coins!");
        } else {
          toast.success("Assessment submitted successfully! Proctor recording stored.");
        }
      } else if (res.alreadyAttempted) {
        toast.error(res.error || "You have already submitted this scheduled assessment.");
        setAlreadyAttemptedScheduled(true);
      } else {
        toast.error(res.error || "Error submitting test. Please try again.");
      }
    } catch (err) {
      console.error("Submission failed:", err);
      toast.error("Submission failed. Please check network connection.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Retake test (only allowed for Normal assessments — Scheduled is strictly 1 attempt)
  const handleRetakeTest = async () => {
    if (test?.test_type === "scheduled") {
      toast.info("Scheduled assessments can only be attempted once.");
      return;
    }
    try {
      localStorage.removeItem("edusphere_active_paused_test");
      if (walletAddress) {
        localStorage.removeItem(`edusphere_paused_test_${walletAddress.toLowerCase()}`);
      }
      const sName =
        localStorage.getItem("username") ||
        localStorage.getItem("studentName") ||
        localStorage.getItem("name") ||
        "";
      if (sName) {
        localStorage.removeItem(`edusphere_paused_test_${sName.toLowerCase()}`);
      }
      sessionStorage.removeItem(`test_answers_${id}`);
      window.dispatchEvent(new Event("edusphere_test_paused_change"));
    } catch (e) {}

    setSelectedAnswers({});
    selectedAnswersRef.current = {};
    setFlaggedQuestions({});
    setTabSwitchCount(0);
    setShowCheatingWarning(false);
    setTestResult(null);
    setCurrentIndex(0);
    await loadTest();
    setPhase("instructions");
  };

  if (loading) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center ${isDarkMode ? "bg-gray-900 text-white" : "bg-amber-50 text-gray-900"
          }`}
      >
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-4 border-amber-400 border-t-transparent rounded-full animate-spin"></div>
          <p className="font-semibold text-amber-400">Loading Question Bank & Assessment...</p>
        </div>
      </div>
    );
  }

  if (!test) {
    return null;
  }

  if (alreadyAttemptedScheduled) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center p-6 ${
          isDarkMode
            ? "bg-gradient-to-br from-black via-gray-900 to-gray-800 text-white"
            : "bg-transparent text-slate-900"
        }`}
      >
        <div
          className={`max-w-lg w-full rounded-3xl p-8 border text-center shadow-2xl ${
            isDarkMode ? "bg-gray-900/90 border-amber-500/30" : "light-glass-card"
          }`}
        >
          <div className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <FiCheckCircle className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black mb-2">Scheduled Assessment Already Completed</h2>
          <p className={`text-sm mb-6 leading-relaxed ${isDarkMode ? "text-gray-300" : "text-slate-600"}`}>
            You have already submitted <strong>{test.title}</strong>. Scheduled assessments allow strictly{" "}
            <strong>1 attempt</strong> per student.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              onClick={() => navigate("/my-test-marks")}
              className="px-6 py-3 rounded-xl font-bold text-sm bg-gradient-to-r from-emerald-500 to-emerald-400 text-black hover:from-emerald-400 hover:to-emerald-300 transition-all shadow-lg"
            >
              View My Score
            </button>
            <button
              onClick={() => navigate("/tests")}
              className={`px-6 py-3 rounded-xl font-bold text-sm border transition-colors ${
                isDarkMode
                  ? "bg-gray-800 border-gray-700 text-white hover:bg-gray-700"
                  : "bg-white border-slate-300 text-slate-800 hover:bg-slate-50"
              }`}
            >
              Back to All Tests
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Answer count calculation (evaluated across all questions)
  const totalQuestions = questions.length;
  const answeredCount = questions.reduce((acc, q, idx) => {
    const qId = q._id ? String(q._id) : (q.id ? String(q.id) : "");
    const qText = (q.question || "").trim();
    const hasAnswer =
      selectedAnswers[idx] !== undefined ||
      selectedAnswers[String(idx)] !== undefined ||
      (qId && selectedAnswers[qId] !== undefined) ||
      (qText && selectedAnswers[qText] !== undefined) ||
      (q.question && selectedAnswers[q.question] !== undefined);
    return acc + (hasAnswer ? 1 : 0);
  }, 0);

  const currentQ = questions[currentIndex] || {};
  const currentQId = currentQ._id ? String(currentQ._id) : (currentQ.id ? String(currentQ.id) : "");
  const currentQText = (currentQ.question || "").trim();
  const currentSelectedOption =
    selectedAnswers[currentIndex] !== undefined
      ? selectedAnswers[currentIndex]
      : (selectedAnswers[String(currentIndex)] !== undefined
          ? selectedAnswers[String(currentIndex)]
          : (currentQId && selectedAnswers[currentQId] !== undefined
              ? selectedAnswers[currentQId]
              : (currentQText && selectedAnswers[currentQText] !== undefined
                  ? selectedAnswers[currentQText]
                  : selectedAnswers[currentQ.question])));

  const isCurrentFlagged = Boolean(
    flaggedQuestions[currentIndex] ||
    flaggedQuestions[String(currentIndex)] ||
    (currentQId && flaggedQuestions[currentQId]) ||
    (currentQText && flaggedQuestions[currentQText])
  );

  // Timer warning status
  const isTimeCritical = timeLeft < 120; // < 2 mins

  return (
    <div
      onCopy={phase === "test" ? handlePreventCopy : undefined}
      onPaste={phase === "test" ? handlePreventPaste : undefined}
      onContextMenu={phase === "test" ? handleContextMenu : undefined}
      className={`min-h-screen ${isDarkMode
          ? "bg-gradient-to-br from-black via-gray-900 to-gray-800 text-gray-100"
          : "bg-transparent text-slate-900"
        } ${phase === "test" ? "select-none" : ""} transition-colors duration-300`}
    >
      {/* Hidden canvas for brightness analysis */}
      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />

      {/* ============================================================== */}
      {/* PHASE 1: INSTRUCTIONS & WALLET VERIFICATION */}
      {/* ============================================================== */}
      {phase === "instructions" && (
        <div className="max-w-4xl mx-auto px-6 py-12">
          {/* Back button */}
          <button
            onClick={() => navigate("/tests")}
            className={`flex items-center gap-2 text-sm font-semibold mb-8 transition-colors ${isDarkMode ? "text-amber-400 hover:text-amber-300" : "text-amber-700 hover:text-amber-800"}`}
          >
            <FiArrowLeft className="w-4 h-4" />
            <span>Back to All Assessments</span>
          </button>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className={`rounded-3xl p-8 md:p-12 border shadow-2xl ${isDarkMode ? "bg-gray-900/90 border-amber-500/30" : "light-glass-card"
              }`}
          >
            {/* Header */}
            <div className={`flex flex-wrap items-center justify-between gap-4 mb-6 pb-6 border-b ${isDarkMode ? "border-gray-700/40" : "border-slate-200"}`}>
              <div>
                <span className={`text-xs px-3 py-1 rounded-full font-semibold uppercase tracking-wider border ${
                  isDarkMode ? "bg-amber-500/20 text-amber-400 border-amber-400/30" : "bg-amber-100/80 text-amber-800 border-amber-300"
                }`}>
                  {test.difficulty || "Intermediate"} Assessment
                </span>
                <h1 className="text-3xl md:text-4xl font-black mt-2">{test.title}</h1>
              </div>
              <div className="text-right">
                <span className={`text-xs block ${isDarkMode ? "text-gray-400" : "text-slate-500"}`}>Created by</span>
                <span className={`font-semibold ${isDarkMode ? "text-amber-400" : "text-amber-700"}`}>{test.author_name || "Faculty"}</span>
              </div>
            </div>

            {/* Description */}
            <p className={`text-base leading-relaxed mb-8 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
              {test.description}
            </p>

            {/* Test Metadata Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center">
                <FiClock className="w-6 h-6 text-amber-400 mx-auto mb-1" />
                <span className="text-xs text-gray-400 block">Clock Time</span>
                <span className="text-lg font-bold">{test.duration_minutes || 15} Minutes</span>
              </div>
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center">
                <FiHelpCircle className="w-6 h-6 text-amber-400 mx-auto mb-1" />
                <span className="text-xs text-gray-400 block">Questions</span>
                <span className="text-lg font-bold">{questions.length} MCQs</span>
              </div>
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center">
                <FiAward className="w-6 h-6 text-amber-400 mx-auto mb-1" />
                <span className="text-xs text-gray-400 block">Passing Mark</span>
                <span className="text-lg font-bold">{test.passing_score || 60}%</span>
              </div>
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center">
                <FiShield className="w-6 h-6 text-emerald-400 mx-auto mb-1" />
                <span className="text-xs text-gray-400 block">Attempts Allowed</span>
                <span className="text-lg font-bold text-emerald-400">
                  {test.test_type === "scheduled" ? "1 Attempt Only" : "Unlimited"}
                </span>
              </div>
            </div>

            {/* Wallet Verification Card */}
            <div
              className={`p-5 rounded-2xl border mb-8 flex flex-col sm:flex-row items-center justify-between gap-4 ${walletConnected
                  ? "bg-emerald-500/10 border-emerald-500/30"
                  : "bg-amber-500/10 border-amber-500/30"
                }`}
            >
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${walletConnected ? "bg-emerald-500/20 text-emerald-400" : "bg-amber-500/20 text-amber-400"
                    }`}
                >
                  <FiShield className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">
                    {walletConnected ? "MetaMask Wallet Connected" : "Wallet Connection Required"}
                  </h4>
                  <p className="text-xs text-gray-400">
                    {walletConnected
                      ? `Candidate Identity: ${walletAddress}`
                      : "Connect your MetaMask wallet to authenticate your student assessment."}
                  </p>
                </div>
              </div>

              {!walletConnected ? (
                <button
                  onClick={connectWallet}
                  className="px-5 py-2.5 rounded-xl font-bold text-xs bg-amber-400 text-black hover:bg-amber-300 transition-all shadow-md shadow-amber-400/20 whitespace-nowrap"
                >
                  Connect MetaMask
                </button>
              ) : (
                <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-500/40">
                  <FiCheckCircle className="w-4 h-4" />
                  Verified
                </span>
              )}
            </div>

            {/* Instructions list */}
            <div className={`rounded-2xl p-6 border mb-8 space-y-3 ${
              isDarkMode ? "bg-black/20 border-gray-700/40" : "bg-slate-50/90 border-slate-200"
            }`}>
              <h3 className={`font-bold text-base flex items-center gap-2 ${isDarkMode ? "text-amber-400" : "text-amber-700"}`}>
                <FiAlertTriangle className="w-5 h-5" />
                <span>Test Instructions & Academic Integrity Rules</span>
              </h3>
              <ul className={`text-sm space-y-2 list-disc list-inside ${isDarkMode ? "text-gray-300" : "text-slate-700"}`}>
                <li>
                  <strong>Multiple Choice Only:</strong> Each question has 4 options with exactly 1 correct solution.
                </li>
                <li>
                  <strong>Random Question Pool:</strong> Questions and options are sampled dynamically from our verified
                  question bank for each attempt.
                </li>
                <li>
                  <strong className={isDarkMode ? "text-red-400" : "text-red-600"}>Strict Anti-Copy Protection:</strong> Copying question text, pasting,
                  and right-clicking are strictly disabled.
                </li>
                <li>
                  <strong className={isDarkMode ? "text-red-400" : "text-red-600"}>⚠️ Screen-Switch Auto-Submit Rule:</strong> Changing screens, switching browser tabs, or minimizing the window <strong>more than 3 times</strong> will trigger an <strong>immediate automatic submission</strong> of your test.
                </li>
                <li>
                  <strong className={isDarkMode ? "text-cyan-400" : "text-cyan-700"}>📷🎙️ Camera &amp; Audio Proctoring:</strong> You will be asked to grant Camera and Microphone Audio permissions before starting so your session is proctored properly.
                </li>
                <li>
                  <strong>Timer Auto-Submission:</strong> When the countdown reaches 00:00, your test will automatically
                  be graded.
                </li>
                <li>
                  <strong>Verified Review:</strong> After submitting, you will immediately see your score, pass/fail status,
                  and full educator explanations for every question.
                </li>
              </ul>
            </div>

            {/* Start Button */}
            <button
              onClick={handleStartAssessment}
              disabled={!walletConnected}
              className={`w-full py-4 rounded-2xl font-black text-base transition-all flex items-center justify-center gap-2 shadow-xl ${walletConnected
                  ? "bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-black shadow-amber-500/25 active:scale-98 cursor-pointer"
                  : "bg-gray-700 text-gray-400 cursor-not-allowed"
                }`}
            >
              <FiCamera className="w-5 h-5" />
              <span>{walletConnected ? "Continue to Camera Setup →" : "Connect Wallet to Begin"}</span>
            </button>
          </motion.div>
        </div>
      )}

      {/* ============================================================== */}
      {/* PHASE 1.5: CAMERA PROCTORING SETUP */}
      {/* ============================================================== */}
      {phase === "camera" && (
        <div className="max-w-2xl mx-auto px-6 py-12">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className={`rounded-3xl p-8 md:p-10 border shadow-2xl ${isDarkMode ? "bg-gray-900/90 border-amber-500/30" : "bg-white border-amber-300"
              }`}
          >
            {/* Header */}
            <div className="text-center mb-6">
              <div className="w-16 h-16 rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center mx-auto mb-4 text-amber-400">
                <FiCamera className="w-8 h-8" />
              </div>
              <h2 className="text-2xl md:text-3xl font-black mb-2">Camera &amp; Audio Proctoring Setup</h2>
              <p className={`text-sm leading-relaxed ${isDarkMode ? "text-gray-400" : "text-gray-600"}`}>
                Choose your recording audio option below and grant browser permissions before starting the assessment.
              </p>
            </div>

            {/* Recording Mode Option: With Audio vs Video Only (Asked BEFORE granting permission) */}
            <div className={`rounded-2xl p-4 border mb-5 ${isDarkMode ? "bg-gray-800/80 border-amber-500/30" : "bg-amber-50/80 border-amber-200"}`}>
              <div className="flex items-center justify-between gap-3 mb-2.5">
                <span className={`text-xs font-bold uppercase tracking-wider ${isDarkMode ? "text-amber-300" : "text-amber-800"}`}>
                  Proctor Recording Audio Option
                </span>
                <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                  recordWithAudio
                    ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                    : "bg-gray-700/40 text-gray-400 border border-gray-600"
                }`}>
                  {recordWithAudio ? "🎙️ Video + Audio" : "📹 Video Only"}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setRecordWithAudio(true);
                    if (cameraPermission === "granted" && audioPermission !== "granted") {
                      requestCamera(true);
                    }
                  }}
                  className={`p-3 rounded-xl border text-left text-xs transition-all flex items-center gap-2.5 ${
                    recordWithAudio
                      ? "bg-amber-500/20 border-amber-400 text-amber-300 font-bold shadow-sm"
                      : isDarkMode ? "bg-gray-900/60 border-gray-700 text-gray-400 hover:border-gray-600" : "bg-white border-slate-200 text-slate-600"
                  }`}
                >
                  <FiMic className="w-4 h-4 shrink-0 text-emerald-400" />
                  <div>
                    <div>Record with Audio (Mic + Cam)</div>
                    <div className="text-[10px] opacity-75 font-normal">Asks camera &amp; microphone permission</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecordWithAudio(false);
                    if (cameraPermission === "granted" && audioPermission === "granted") {
                      requestCamera(false);
                    }
                  }}
                  className={`p-3 rounded-xl border text-left text-xs transition-all flex items-center gap-2.5 ${
                    !recordWithAudio
                      ? "bg-amber-500/20 border-amber-400 text-amber-300 font-bold shadow-sm"
                      : isDarkMode ? "bg-gray-900/60 border-gray-700 text-gray-400 hover:border-gray-600" : "bg-white border-slate-200 text-slate-600"
                  }`}
                >
                  <FiMicOff className="w-4 h-4 shrink-0 text-gray-400" />
                  <div>
                    <div>Record Video Only</div>
                    <div className="text-[10px] opacity-75 font-normal">Asks camera permission only</div>
                  </div>
                </button>
              </div>
            </div>

            {/* What is monitored */}
            <div className={`rounded-2xl p-5 border mb-6 space-y-2.5 text-sm ${isDarkMode ? "bg-gray-800/60 border-gray-700" : "bg-amber-50 border-amber-200"
              }`}>
              <div className="flex items-start gap-3">
                <FiSun className="text-amber-400 w-4 h-4 mt-0.5 shrink-0" />
                <span><strong>Room Brightness:</strong> Ensure you are in a well-lit area. Low-light environments trigger a red warning dot.</span>
              </div>
              <div className="flex items-start gap-3">
                <FiMic className="text-emerald-400 w-4 h-4 mt-0.5 shrink-0" />
                <span><strong>Audio Proctoring:</strong> When &ldquo;Record with Audio&rdquo; is selected, both your voice/room audio and video are recorded for educator review.</span>
              </div>
              <div className="flex items-start gap-3">
                <FiVideo className="text-cyan-400 w-4 h-4 mt-0.5 shrink-0" />
                <span><strong>Live Feed:</strong> A small camera widget stays visible in the corner while you test. 🟢 = all clear, 🔴 = issue detected.</span>
              </div>
            </div>

            {/* Camera Preview Area */}
            <div className="relative mb-6 rounded-2xl overflow-hidden bg-black border border-gray-700 aspect-video flex items-center justify-center">
              {cameraPermission === "granted" ? (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover rounded-2xl"
                  />
                  {/* Status overlay badge */}
                  <div className="absolute top-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold backdrop-blur-sm bg-black/70 border border-white/10">
                    <span
                      className={`w-3.5 h-3.5 rounded-full animate-pulse ${isCheating ? "bg-red-500 shadow-red-500/80 shadow-md" : "bg-emerald-400 shadow-emerald-400/80 shadow-md"
                        }`}
                    />
                    <span className={isCheating ? "text-red-400 font-extrabold" : "text-emerald-400 font-bold"}>
                      {isCheating ? `🔴 ${cheatReason || "Cheating Detected"}` : "🟢 Proper Brightness • Clear"}
                    </span>
                  </div>
                  {/* Brightness indicator */}
                  <div className="absolute top-3 right-3 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold backdrop-blur-sm bg-black/70 border border-white/10">
                    <FiSun className={`w-3.5 h-3.5 ${brightness < 65 ? "text-red-400" : brightness < 100 ? "text-amber-400" : "text-emerald-400"}`} />
                    <span className={brightness < 65 ? "text-red-400" : brightness < 100 ? "text-amber-400" : "text-emerald-400"}>
                      {brightness < 65 ? "Low Light" : brightness < 100 ? "Adequate" : "Optimal"}
                    </span>
                  </div>
                  {/* Brightness & Microphone Audio status bottom */}
                  <div className="absolute bottom-3 left-3 right-3 flex flex-wrap gap-2 justify-center">
                    <span className={`px-3.5 py-1.5 rounded-full text-xs font-bold shadow-lg ${brightness < 65
                        ? "bg-red-500 text-white animate-pulse"
                        : "bg-emerald-500 text-black"
                      }`}>
                      {brightness < 65 ? "⚠️ Low Brightness (Too Dark)" : "☀️ Proper Brightness Area"} • {Math.round((brightness / 255) * 100)}%
                    </span>
                    {audioPermission === "granted" && (
                      <span className="px-3.5 py-1.5 rounded-full text-xs font-bold shadow-lg bg-cyan-500 text-black flex items-center gap-1.5">
                        <FiMic className="w-3.5 h-3.5" />
                        <span>Mic Active</span>
                        <span className="inline-block w-10 h-1.5 rounded-full bg-black/25 overflow-hidden">
                          <span
                            className="block h-full bg-black transition-all duration-100"
                            style={{ width: `${Math.max(12, audioLevel)}%` }}
                          />
                        </span>
                      </span>
                    )}
                  </div>
                </>
              ) : cameraPermission === "denied" ? (
                <div className="flex flex-col items-center gap-3 text-center p-6">
                  <FiXCircle className="w-12 h-12 text-red-400" />
                  <p className="text-red-400 font-bold">Camera Access Denied</p>
                  <p className="text-xs text-gray-400">Please allow camera access in your browser settings and reload the page.</p>
                </div>
              ) : cameraPermission === "requesting" ? (
                <div className="flex flex-col items-center gap-3">
                  <div className="w-10 h-10 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" />
                  <p className="text-amber-400 font-semibold text-sm">Requesting camera access…</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-4 text-center p-6">
                  <FiCamera className="w-14 h-14 text-gray-500" />
                  <p className={`text-sm ${isDarkMode ? "text-gray-400" : "text-gray-600"}`}>
                    Your camera is not yet active.<br />Click the button below to enable it.
                  </p>
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="space-y-3">
              {cameraPermission !== "granted" ? (
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => requestCamera()}
                  disabled={cameraPermission === "requesting"}
                  className="w-full py-4 rounded-2xl font-black text-sm bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-black shadow-xl shadow-amber-400/25 flex items-center justify-center gap-2 transition-all disabled:opacity-70 disabled:cursor-not-allowed"
                >
                  <FiCamera className="w-5 h-5" />
                  <span>
                    {cameraPermission === "requesting"
                      ? "Requesting Permissions…"
                      : recordWithAudio
                      ? "Allow Camera & Microphone Permission →"
                      : "Allow Camera Permission →"}
                  </span>
                </motion.button>
              ) : (
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={handleCameraReady}
                  disabled={isCheating}
                  className={`w-full py-4 rounded-2xl font-black text-sm flex items-center justify-center gap-2 shadow-xl transition-all ${isCheating
                      ? "bg-red-700/60 text-red-300 cursor-not-allowed border border-red-500/40"
                      : "bg-gradient-to-r from-emerald-500 to-emerald-400 hover:from-emerald-400 hover:to-emerald-300 text-black shadow-emerald-400/25"
                    }`}
                >
                  <FiCheckCircle className="w-5 h-5" />
                  <span>
                    {isCheating
                      ? "⚠️ Low Brightness Area — Please improve room lighting to proceed"
                      : "✅ Brightness & Camera OK — Proceed to Assessment"}
                  </span>
                </motion.button>
              )}

              <button
                onClick={() => setPhase("instructions")}
                className={`w-full py-3 rounded-xl font-medium text-sm transition-colors ${isDarkMode ? "hover:bg-gray-800 text-gray-400" : "hover:bg-gray-100 text-gray-600"
                  }`}
              >
                ← Back to Instructions
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* ============================================================== */}
      {/* PHASE 2: ACTIVE ASSESSMENT ENGINE */}
      {/* ============================================================== */}
      {phase === "test" && (
        <div className="min-h-screen flex flex-col">
          {/* Top Bar */}
          <header
            className={`sticky top-0 z-30 px-6 py-4 border-b backdrop-blur-md flex flex-wrap items-center justify-between gap-4 shadow-sm ${
              isDarkMode
                ? "bg-gray-900/95 border-amber-500/20 text-white"
                : "bg-white/95 border-amber-200/80 text-slate-900"
            }`}
          >
            <div className="flex items-center gap-4">
              <span className="font-extrabold text-xl text-amber-500 tracking-tight">Edusphere Exam</span>
              <span
                className={`hidden sm:inline text-xs px-2.5 py-1 rounded-md border font-medium ${
                  isDarkMode
                    ? "bg-amber-500/20 text-amber-300 border-amber-500/30"
                    : "bg-amber-50 text-amber-800 border-amber-200"
                }`}
              >
                {test.title}
              </span>
            </div>

            {/* Center: Reverse Clocktime Countdown & Screen Switch Monitor */}
            <div className="flex flex-wrap items-center gap-3">
              <div
                className={`flex items-center gap-2 px-4 py-2 rounded-full font-mono text-sm sm:text-base font-extrabold border transition-all tabular-nums ${
                  isTimeCritical
                    ? "bg-red-500/20 text-red-500 border-red-500 animate-pulse shadow-lg shadow-red-500/20"
                    : isDarkMode
                    ? "bg-amber-500/20 text-amber-300 border-amber-400/50 shadow-md shadow-amber-500/10"
                    : "bg-amber-100 text-amber-900 border-amber-400 shadow-sm"
                }`}
                title={`Total Test Clocktime: ${test.duration_minutes || 15} Minutes`}
              >
                <FiClock className="w-4 h-4 shrink-0" />
                <span className="text-[11px] uppercase tracking-wider font-sans opacity-85">Clocktime:</span>
                <span>{formatTime(timeLeft)}</span>
              </div>

              {/* Screen Switches Counter */}
              <div
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border ${tabSwitchCount === 0
                    ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                    : tabSwitchCount >= 3
                      ? "bg-red-500/25 text-red-300 border-red-500 animate-pulse shadow-md shadow-red-500/30"
                      : "bg-amber-500/20 text-amber-400 border-amber-500/40"
                  }`}
                title="Screen switches allowed: maximum 3 before automatic submission"
              >
                <FiMonitor className="w-3.5 h-3.5" />
                <span>Switches: {tabSwitchCount}/3</span>
              </div>
            </div>

            {/* Right: Progress and Submit */}
            <div className="flex items-center gap-3">
              <span className="text-xs text-gray-400 hidden sm:inline">
                Answered: <strong className="text-amber-400">{answeredCount}</strong> / {totalQuestions}
              </span>
              <button
                onClick={() => setShowSubmitConfirm(true)}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-amber-400 text-black hover:bg-amber-300 shadow-md shadow-amber-400/20 transition-all cursor-pointer"
              >
                Submit Test
              </button>
            </div>
          </header>

          {/* ── Floating Camera Proctoring Widget (Live Detection & Recording) ── */}
          {showCamWidget && cameraStream && (
            <div className="fixed bottom-5 right-5 z-50">
              <div
                className={`relative rounded-2xl overflow-hidden border-2 shadow-2xl transition-all duration-200 ${isCheating
                    ? "border-red-500 shadow-red-500/50 ring-4 ring-red-500/25"
                    : "border-emerald-500 shadow-emerald-400/30 ring-4 ring-emerald-500/20"
                  }`}
                style={{ width: 195, height: 155 }}
              >
                <video
                  ref={widgetVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />

                {/* Top Bar: Live Status Dot & REC indicator */}
                <div className="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-none">
                  {/* Real-time Status Dot: Green (all clear) <-> Red (cheating detected) */}
                  <div
                    className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full backdrop-blur-md border ${isCheating
                        ? "bg-red-950/80 border-red-500/50 text-red-300"
                        : "bg-emerald-950/80 border-emerald-500/50 text-emerald-300"
                      }`}
                  >
                    <span
                      className={`w-3 h-3 rounded-full animate-pulse ${isCheating
                          ? "bg-red-500 shadow-lg shadow-red-500"
                          : "bg-emerald-400 shadow-lg shadow-emerald-400"
                        }`}
                    />
                    <span className="text-[10px] font-black uppercase tracking-wider">
                      {isCheating ? "RED • ALERT" : "GREEN • OK"}
                    </span>
                  </div>

                  {/* Recording Indicator */}
                  <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/70 backdrop-blur-sm border border-red-500/40 text-[9px] font-bold text-red-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
                    <span>{audioPermission === "granted" ? "REC + MIC" : "REC"}</span>
                  </div>
                </div>

                {/* Cheat Notification Banner Overlay */}
                {isCheating ? (
                  <div className="absolute bottom-7 left-1 right-1 bg-red-600/95 text-white text-[10px] font-black px-1.5 py-0.5 rounded text-center leading-tight shadow-md animate-bounce">
                    ⚠️ {cheatReason || "Low Brightness Detected!"}
                  </div>
                ) : (
                  <div className="absolute bottom-7 left-1 right-1 bg-black/60 backdrop-blur-sm text-emerald-300 text-[9px] font-bold px-1.5 py-0.5 rounded text-center">
                    🟢 Proper Brightness • Clear
                  </div>
                )}

                {/* Live Brightness Indicator */}
                <div className="absolute bottom-1 left-1 right-1 flex items-center justify-center text-[9px]">
                  <span
                    className={`px-2 py-0.5 rounded-full font-mono font-bold shadow-sm ${brightness < 65
                        ? "bg-red-500/90 text-white animate-pulse"
                        : "bg-black/75 text-emerald-300 border border-emerald-400/40"
                      }`}
                  >
                    {brightness < 65 ? "🌙 Too Dark" : `☀️ Brightness: ${Math.round((brightness / 255) * 100)}%`}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Main Assessment Body */}
          <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-4 gap-8">
            {/* Left 3 cols: Question & Options & Directly Visible Navigation */}
            <div className="lg:col-span-3 flex flex-col">
              <div
                className={`p-6 sm:p-8 rounded-3xl border shadow-2xl mb-6 ${isDarkMode
                    ? "bg-gray-900/90 border-amber-500/20 text-white"
                    : "light-glass-card text-slate-900"
                  }`}
              >
                {/* Question meta bar */}
                <div className={`flex items-center justify-between mb-6 pb-4 border-b ${isDarkMode ? "border-gray-800" : "border-slate-200"}`}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-sm font-extrabold px-3.5 py-1.5 rounded-xl border shadow-sm ${
                      isDarkMode ? "bg-amber-500/20 text-amber-400 border-amber-400/40" : "bg-amber-100/90 text-amber-800 border-amber-300"
                    }`}>
                      Question {currentIndex + 1} of {totalQuestions}
                    </span>
                    {isCurrentFlagged && (
                      <span className={`text-xs px-2.5 py-1 rounded-lg border font-semibold flex items-center gap-1 ${
                        isDarkMode ? "bg-purple-500/20 text-purple-400 border-purple-500/30" : "bg-purple-50 text-purple-700 border-purple-200"
                      }`}>
                        <FiFlag className="w-3.5 h-3.5" /> Flagged for Review
                      </span>
                    )}
                    {currentSelectedOption !== undefined && (
                      <span className={`text-xs px-2.5 py-1 rounded-lg border font-semibold flex items-center gap-1 ${
                        isDarkMode ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/30" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}>
                        <FiCheckCircle className="w-3.5 h-3.5" /> Answered
                      </span>
                    )}
                  </div>

                  <button
                    onClick={handleToggleFlag}
                    className={`text-xs font-semibold px-3 py-1.5 rounded-xl border transition-all flex items-center gap-1.5 ${isCurrentFlagged
                        ? isDarkMode ? "bg-purple-500/20 text-purple-300 border-purple-500/40" : "bg-purple-100 text-purple-700 border-purple-300"
                        : isDarkMode
                          ? "bg-gray-800/60 hover:bg-gray-700 text-gray-300 border-gray-700 cursor-pointer"
                          : "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300 cursor-pointer"
                      }`}
                  >
                    <FiFlag className="w-3.5 h-3.5" />
                    <span>{isCurrentFlagged ? "Unflag Question" : "Flag for Review"}</span>
                  </button>
                </div>

                {/* Question Diagram / Image if uploaded by educator */}
                {currentQ.question_image && (
                  <div
                    onClick={() =>
                      setZoomImage({
                        src: currentQ.question_image,
                        alt: `Question #${currentIndex + 1} Diagram`
                      })
                    }
                    className="group relative mb-6 rounded-2xl overflow-hidden border-2 border-amber-400/40 bg-black/60 p-3 flex flex-col items-center justify-center shadow-xl cursor-zoom-in hover:border-amber-400 transition-all"
                  >
                    <img
                      src={currentQ.question_image}
                      alt={`Question #${currentIndex + 1} Diagram`}
                      className="max-h-96 w-auto object-contain rounded-xl transition-transform duration-200 group-hover:scale-[1.01]"
                    />
                    <div className="mt-2.5 flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/20 text-amber-400 border border-amber-400/30 text-xs font-bold group-hover:bg-amber-400 group-hover:text-black transition-colors">
                      <FiZoomIn className="w-3.5 h-3.5" />
                      <span>Click diagram to zoom in & view fullscreen</span>
                    </div>
                  </div>
                )}

                {/* Question Statement */}
                {currentQ.question && (
                  <div
                    className={`p-6 rounded-2xl border mb-6 text-lg sm:text-xl font-bold leading-relaxed ${isDarkMode
                        ? "bg-black/40 border-gray-800 text-white"
                        : "bg-amber-50/60 border-amber-200 text-gray-900"
                      }`}
                  >
                    {currentQ.question}
                  </div>
                )}

                {/* Options List */}
                <div className="space-y-3 mb-8">
                  {currentQ.options &&
                    currentQ.options.map((option, optIdx) => {
                      const isSelected = currentSelectedOption === optIdx;
                      const optionLetters = ["A", "B", "C", "D"];
                      const optImg = currentQ.option_images && currentQ.option_images[optIdx];

                      return (
                        <div
                          key={optIdx}
                          onClick={() => handleOptionSelect(optIdx)}
                          className={`p-4 sm:p-5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer transition-all ${isSelected
                              ? isDarkMode
                                ? "bg-amber-500/20 border-amber-400 text-amber-300 shadow-lg shadow-amber-400/15 scale-[1.01]"
                                : "bg-amber-50 border-amber-500 text-amber-900 shadow-lg shadow-amber-500/15 scale-[1.01]"
                              : isDarkMode
                                ? "bg-gray-800/40 border-gray-800 hover:border-gray-700 hover:bg-gray-800/80 text-gray-300"
                                : "bg-white border-slate-200 hover:border-amber-300 hover:bg-amber-50/40 text-slate-800"
                            }`}
                        >
                          <div className="flex items-center gap-4 flex-1">
                            <div
                              className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-sm shrink-0 transition-colors ${isSelected
                                  ? "bg-amber-400 text-black shadow-md shadow-amber-400/20"
                                  : isDarkMode
                                    ? "bg-gray-800 text-gray-400 border border-gray-700"
                                    : "bg-gray-100 text-gray-600 border border-gray-200"
                                }`}
                            >
                              {optionLetters[optIdx] || optIdx + 1}
                            </div>
                            {option && (
                              <span className="text-base sm:text-lg font-medium flex-1">{option}</span>
                            )}
                          </div>

                          {/* Option Diagram Image if uploaded by educator */}
                          {optImg && (
                            <div
                              onClick={(e) => {
                                e.stopPropagation();
                                setZoomImage({
                                  src: optImg,
                                  alt: `Option ${optionLetters[optIdx]} Diagram`
                                });
                              }}
                              className="group/opt relative rounded-xl overflow-hidden border border-gray-700/80 bg-black/50 p-1.5 flex flex-col items-center justify-center shrink-0 cursor-zoom-in hover:border-amber-400 transition-all"
                              title="Click to view and zoom option diagram"
                            >
                              <img
                                src={optImg}
                                alt={`Option ${optionLetters[optIdx]} diagram`}
                                className="max-h-24 sm:max-h-28 object-contain rounded-lg"
                              />
                              <span className="text-[10px] text-amber-300 font-bold mt-1 flex items-center gap-1 group-hover/opt:text-amber-400">
                                <FiZoomIn className="w-3 h-3" /> Click to zoom
                              </span>
                            </div>
                          )}

                          {isSelected && (
                            <FiCheckCircle className="w-5 h-5 text-amber-400 shrink-0" />
                          )}
                        </div>
                      );
                    })}
                </div>

                {/* ── HIGHLY VISIBLE NAVIGATION BAR DIRECTLY BELOW EVERY MCQ ── */}
                <div className="pt-6 border-t border-gray-800/80 flex flex-col sm:flex-row items-center justify-between gap-4">
                  {/* Left: Clear Selection */}
                  <button
                    onClick={handleClearSelection}
                    disabled={currentSelectedOption === undefined}
                    className={`text-xs font-semibold px-4 py-2.5 rounded-xl border transition-all ${currentSelectedOption !== undefined
                        ? "text-gray-300 hover:text-amber-400 hover:bg-amber-500/10 border-gray-700 cursor-pointer"
                        : "text-gray-600 border-gray-800 cursor-not-allowed opacity-50"
                      }`}
                  >
                    Clear Selection
                  </button>

                  {/* Center / Right: BACK and NEXT Buttons */}
                  <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                    {/* BACK BUTTON */}
                    <button
                      onClick={handlePrev}
                      disabled={currentIndex === 0}
                      className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl font-bold text-sm border shadow-md transition-all ${currentIndex > 0
                          ? "bg-gray-800 hover:bg-gray-700 text-white border-gray-700 hover:scale-105 active:scale-95 cursor-pointer"
                          : "bg-gray-800/20 text-gray-600 border-gray-800/40 cursor-not-allowed opacity-50"
                        }`}
                      title={currentIndex === 0 ? "You are on the first question" : "Go to previous question"}
                    >
                      <FiChevronLeft className="w-5 h-5" />
                      <span>Back</span>
                    </button>

                    {/* NEXT or FINAL CONFIRMATION BUTTON */}
                    {currentIndex < totalQuestions - 1 ? (
                      <button
                        onClick={handleNext}
                        className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-8 py-3.5 rounded-2xl font-black text-sm bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-black shadow-xl shadow-amber-500/25 transition-all hover:scale-105 active:scale-95 cursor-pointer"
                        title="Go to next question"
                      >
                        <span>Next</span>
                        <FiChevronRight className="w-5 h-5" />
                      </button>
                    ) : (
                      <button
                        onClick={() => setShowSubmitConfirm(true)}
                        className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-8 py-3.5 rounded-2xl font-black text-sm bg-gradient-to-r from-emerald-500 to-emerald-400 hover:from-emerald-400 hover:to-emerald-300 text-black shadow-xl shadow-emerald-500/30 transition-all hover:scale-105 active:scale-95 cursor-pointer animate-pulse"
                        title="Final question: review and submit test"
                      >
                        <FiCheckCircle className="w-5 h-5" />
                        <span>Final Confirmation & Submit</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Right 1 col: Clocktime Countdown & Question Palette */}
            <div
              className={`rounded-2xl p-6 border h-fit space-y-5 ${
                isDarkMode ? "bg-gray-900/80 border-gray-800" : "bg-white border-amber-200 shadow-sm"
              }`}
            >
              {/* Reverse Clocktime Countdown Card */}
              <div
                className={`p-4 rounded-2xl border text-center ${
                  isTimeCritical
                    ? "bg-red-500/15 border-red-500/50 text-red-400"
                    : isDarkMode
                    ? "bg-amber-500/10 border-amber-400/30 text-amber-300"
                    : "bg-amber-50 border-amber-300 text-amber-900"
                }`}
              >
                <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase tracking-wider opacity-85 mb-1">
                  <FiClock className="w-3.5 h-3.5" />
                  <span>Clocktime Remaining</span>
                </div>
                <div className="font-mono text-xl font-black tabular-nums tracking-tight">
                  {formatTime(timeLeft)}
                </div>
                <div className="w-full h-1.5 rounded-full bg-black/20 mt-2.5 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-700 ${
                      isTimeCritical ? "bg-red-500" : "bg-amber-400"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(0, Math.round((timeLeft / Math.max(1, (test.duration_minutes || 15) * 60)) * 100))
                      )}%`
                    }}
                  />
                </div>
                <div className="text-[10px] opacity-75 mt-1.5">
                  Allocated: {test.duration_minutes || 15} min • Auto-submits at 00 min 00 sec
                </div>
              </div>

              <h4 className="font-bold text-base mb-4 flex items-center justify-between">
                <span>Question Palette</span>
                <span className="text-xs text-amber-400 font-mono">
                  {answeredCount}/{totalQuestions} Answered
                </span>
              </h4>

              {/* Grid of question buttons */}
              <div className="grid grid-cols-5 gap-2.5 mb-6">
                {questions.map((q, idx) => {
                  const qId = q._id ? String(q._id) : (q.id ? String(q.id) : "");
                  const qText = (q.question || "").trim();
                  const isAnswered =
                    selectedAnswers[idx] !== undefined ||
                    selectedAnswers[String(idx)] !== undefined ||
                    (qId && selectedAnswers[qId] !== undefined) ||
                    (qText && selectedAnswers[qText] !== undefined) ||
                    (q.question && selectedAnswers[q.question] !== undefined);

                  const isFlagged = Boolean(
                    flaggedQuestions[idx] ||
                    flaggedQuestions[String(idx)] ||
                    (qId && flaggedQuestions[qId]) ||
                    (qText && flaggedQuestions[qText])
                  );
                  const isCurrent = currentIndex === idx;

                  let btnStyle = isDarkMode
                    ? "bg-gray-800 text-gray-400 border-gray-700 hover:border-gray-600"
                    : "bg-gray-100 text-gray-600 border-gray-300 hover:border-gray-400";

                  if (isCurrent) {
                    btnStyle = "ring-2 ring-amber-400 font-black text-amber-400 bg-amber-500/20 border-amber-400";
                  } else if (isFlagged) {
                    btnStyle = "bg-purple-500/20 text-purple-400 border-purple-500/40 font-bold";
                  } else if (isAnswered) {
                    btnStyle = "bg-emerald-500/20 text-emerald-400 border-emerald-500/40 font-bold";
                  }

                  return (
                    <button
                      key={idx}
                      onClick={() => setCurrentIndex(idx)}
                      className={`h-10 rounded-xl text-xs font-bold border transition-all flex items-center justify-center ${btnStyle}`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              {/* Legend */}
              <div className="space-y-2 text-xs text-gray-400 pt-4 border-t border-gray-700/40">
                <div className="flex items-center gap-2">
                  <div className="w-3.5 h-3.5 rounded-md bg-emerald-500/20 border border-emerald-500/40"></div>
                  <span>Answered</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3.5 h-3.5 rounded-md bg-purple-500/20 border border-purple-500/40"></div>
                  <span>Flagged for Review</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3.5 h-3.5 rounded-md bg-gray-800 border border-gray-700"></div>
                  <span>Unanswered</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3.5 h-3.5 rounded-md ring-2 ring-amber-400 bg-amber-500/20"></div>
                  <span>Current Question</span>
                </div>
              </div>

              {/* Security info reminder */}
              <div className="mt-6 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-gray-400 flex items-start gap-2">
                <FiLock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>Anti-cheat active: copy/paste disabled. Tab switches are logged.</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* PHASE 3: RESULTS & EDUCATOR SOLUTIONS */}
      {/* ============================================================== */}
      {phase === "results" && testResult && (
        <div className="max-w-4xl mx-auto px-6 py-12">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className={`rounded-3xl p-8 md:p-12 border shadow-2xl mb-8 ${isDarkMode ? "bg-gray-900 border-amber-500/30" : "light-glass-card"
              }`}
          >
            {/* Score Header */}
            <div className="text-center mb-8 pb-8 border-b border-gray-700/40">
              <div
                className={`w-20 h-20 rounded-3xl mx-auto mb-4 flex items-center justify-center text-3xl shadow-xl ${testResult.passed
                    ? "bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 shadow-emerald-500/20"
                    : "bg-red-500/20 border border-red-500/40 text-red-400 shadow-red-500/20"
                  }`}
              >
                {testResult.passed ? <FiCheckCircle className="w-10 h-10" /> : <FiXCircle className="w-10 h-10" />}
              </div>

              <h2 className="text-3xl md:text-4xl font-black mb-2">
                {testResult.passed ? "Assessment Passed! 🎉" : "Assessment Completed"}
              </h2>

              <p className={`text-base ${isDarkMode ? "text-gray-300" : "text-gray-600"}`}>
                {testResult.passed
                  ? `Outstanding performance! You exceeded the ${testResult.passing_score}% requirement.`
                  : `You scored ${testResult.score_percentage}%. The passing mark is ${testResult.passing_score}%. Review solutions below and retake for a new set of questions.`}
              </p>
            </div>

            {/* Results Score Metrics Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center">
                <span className="text-xs text-gray-400 block mb-1">Final Score</span>
                <span className="text-3xl font-black text-amber-400">{testResult.score_percentage}%</span>
              </div>
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-center">
                <span className="text-xs text-gray-400 block mb-1">Correct</span>
                <span className="text-3xl font-black text-emerald-400">
                  {testResult.correct_answers} / {testResult.total_questions}
                </span>
              </div>
              <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-center">
                <span className="text-xs text-gray-400 block mb-1">Incorrect</span>
                <span className="text-3xl font-black text-red-400">{testResult.wrong_answers}</span>
              </div>
              <div className="p-4 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-center">
                <span className="text-xs text-gray-400 block mb-1">Candidate</span>
                <span className="text-xs font-mono font-bold text-blue-400 block truncate">
                  {walletAddress ? `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}` : "Verified"}
                </span>
              </div>
            </div>

            {/* Actions: Retake (Normal Only) or Browse More */}
            <div className="flex flex-wrap gap-4 items-center justify-center mb-12">
              {test?.test_type !== "scheduled" && (
                <button
                  onClick={handleRetakeTest}
                  className="px-6 py-3 rounded-xl font-bold text-sm bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-black shadow-lg shadow-amber-400/20 flex items-center gap-2 transition-all"
                >
                  <FiRefreshCw className="w-4 h-4" />
                  <span>Retake Test (Unlimited Attempts)</span>
                </button>
              )}
              <button
                onClick={() => navigate(isEducator ? "/educator-marks" : "/my-test-marks")}
                className="px-6 py-3 rounded-xl font-bold text-sm bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white shadow-lg shadow-emerald-500/20 flex items-center gap-2 transition-all"
              >
                <FiAward className="w-4 h-4" />
                <span>{isEducator ? "View All Students' Marks" : "View My Test History"}</span>
              </button>
              <button
                onClick={() => navigate("/tests")}
                className={`px-6 py-3 rounded-xl font-bold text-sm border transition-colors ${isDarkMode
                    ? "bg-gray-800 hover:bg-gray-700 text-white border-gray-700"
                    : "bg-gray-100 hover:bg-gray-200 text-gray-800 border-gray-300"
                  }`}
              >
                Back to All Tests
              </button>
            </div>

            {/* Comprehensive Solution Review */}
            <div>
              <h3 className="text-2xl font-black mb-6 flex items-center gap-2 text-amber-400">
                <FiEye className="w-6 h-6" />
                <span>Verified Solutions & Educator Explanations</span>
              </h3>

              <div className="space-y-6">
                {testResult.detailed_review &&
                  testResult.detailed_review.map((item, idx) => {
                    const optionLetters = ["A", "B", "C", "D", "E", "F"];
                    const optionsList = Array.isArray(item.options) ? item.options : [];

                    // Normalize indices reliably (supports numbers, numeric strings, letters, option text)
                    const resolveOptIdx = (val) => {
                      if (val === undefined || val === null || val === -1 || val === "-1") return -1;
                      if (typeof val === "number" && !isNaN(val)) return val;
                      const str = String(val).trim();
                      if (/^\d+$/.test(str)) return parseInt(str, 10);
                      const letterMap = { A: 0, B: 1, C: 2, D: 3, E: 4, F: 5, a: 0, b: 1, c: 2, d: 3, e: 4, f: 5 };
                      if (letterMap[str] !== undefined) return letterMap[str];
                      const found = optionsList.findIndex((o) => String(o).trim().toLowerCase() === str.toLowerCase());
                      return found !== -1 ? found : -1;
                    };

                    let correctOptIdx = resolveOptIdx(item.correct_option);
                    let selectedOptIdx = resolveOptIdx(item.selected_option);

                    // Match by text if index was not resolved
                    if (selectedOptIdx === -1 && item.selected_option_text) {
                      const textMatch = optionsList.findIndex(
                        (o) => String(o).trim().toLowerCase() === String(item.selected_option_text).trim().toLowerCase()
                      );
                      if (textMatch !== -1) selectedOptIdx = textMatch;
                    }

                    // Fallback to checking local session answers if still -1
                    if (selectedOptIdx === -1) {
                      try {
                        const raw = sessionStorage.getItem(`test_answers_${id}`);
                        const parsed = raw ? JSON.parse(raw) : null;
                        if (parsed && (parsed[idx] !== undefined || parsed[String(idx)] !== undefined)) {
                          const val = parsed[idx] !== undefined ? parsed[idx] : parsed[String(idx)];
                          if (val >= 0) selectedOptIdx = Number(val);
                        }
                      } catch (e) {}
                    }

                    // If flagged as correct by grading, ensure selected option matches correct option
                    if (item.is_correct && selectedOptIdx === -1 && correctOptIdx !== -1) {
                      selectedOptIdx = correctOptIdx;
                    }

                    // Verify if text matches
                    const isTextIdentical =
                      selectedOptIdx !== -1 &&
                      correctOptIdx !== -1 &&
                      optionsList[selectedOptIdx] &&
                      optionsList[correctOptIdx] &&
                      String(optionsList[selectedOptIdx]).trim().toLowerCase() ===
                        String(optionsList[correctOptIdx]).trim().toLowerCase();

                    const isCorrect =
                      Boolean(item.is_correct) ||
                      (correctOptIdx !== -1 && selectedOptIdx !== -1 && correctOptIdx === selectedOptIdx) ||
                      isTextIdentical;

                    if (isCorrect && selectedOptIdx === -1 && correctOptIdx !== -1) {
                      selectedOptIdx = correctOptIdx;
                    }

                    const studentOptLetter = selectedOptIdx !== -1 ? optionLetters[selectedOptIdx] : null;
                    const studentAnsText = selectedOptIdx !== -1 && optionsList[selectedOptIdx] ? optionsList[selectedOptIdx] : "";
                    const correctOptLetter = correctOptIdx !== -1 ? optionLetters[correctOptIdx] : "A";
                    const correctAnsText = correctOptIdx !== -1 && optionsList[correctOptIdx] ? optionsList[correctOptIdx] : "";

                    return (
                      <div
                        key={idx}
                        className={`rounded-2xl p-6 border transition-all ${
                          isCorrect
                            ? isDarkMode
                              ? "bg-emerald-950/20 border-emerald-500/50 shadow-md shadow-emerald-500/10"
                              : "bg-emerald-50/80 border-emerald-400 shadow-md shadow-emerald-500/10"
                            : isDarkMode
                            ? "bg-red-950/25 border-red-500/50 shadow-md shadow-red-500/10"
                            : "bg-red-50/80 border-red-300 shadow-md shadow-red-500/10"
                        }`}
                      >
                        {/* Status bar */}
                        <div className="flex items-center justify-between mb-3">
                          <span className="text-xs font-bold uppercase tracking-wider text-gray-400">
                            Question {idx + 1}
                          </span>
                          <span
                            className={`text-xs px-3.5 py-1.5 rounded-full font-black flex items-center gap-1.5 border shadow-sm ${
                              isCorrect
                                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/60"
                                : "bg-red-500/20 text-red-300 border-red-500/60"
                            }`}
                          >
                            {isCorrect ? (
                              <>
                                <FiCheckCircle className="w-4 h-4 text-emerald-400" />
                                <span>✓ Correct Answer</span>
                              </>
                            ) : (
                              <>
                                <FiXCircle className="w-4 h-4 text-red-400" />
                                <span>✗ Incorrect Answer</span>
                              </>
                            )}
                          </span>
                        </div>

                        {/* Answer Banner: Green for Correct, Red+Green for Wrong */}
                        {isCorrect ? (
                          <div className="p-3.5 rounded-2xl bg-emerald-950/50 border border-emerald-500/50 text-xs mb-4 flex items-center gap-2 text-emerald-300 w-full">
                            <span className="w-5 h-5 rounded-full bg-emerald-500 text-black flex items-center justify-center font-black text-[11px] shrink-0">
                              ✓
                            </span>
                            <span className="leading-relaxed break-words">
                              <strong>Your Choice:</strong> {studentOptLetter ? `Option ${studentOptLetter} (${studentAnsText})` : (studentAnsText || `Option ${correctOptLetter}`)} <span className="font-extrabold text-emerald-400">(✓ Correct Solution)</span>
                            </span>
                          </div>
                        ) : (
                          <div className="p-4 rounded-2xl bg-red-950/40 border border-red-500/40 text-xs mb-4 flex flex-col gap-2.5 w-full">
                            <div className="flex items-start gap-2 text-red-300">
                              <span className="w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">
                                ✗
                              </span>
                              <span className="leading-relaxed break-words">
                                <strong>Your Choice:</strong> {studentOptLetter ? `Option ${studentOptLetter} (${studentAnsText})` : <span className="text-amber-400 font-bold bg-amber-500/20 px-2 py-0.5 rounded border border-amber-400/30">Not Answered / Skipped</span>} <span className="font-extrabold text-red-400">(Incorrect)</span>
                              </span>
                            </div>
                            <div className="flex items-start gap-2 bg-emerald-950/80 p-3 rounded-xl border border-emerald-500/40 text-emerald-300 font-bold w-full leading-relaxed">
                              <FiCheckCircle className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                              <span className="break-words">
                                Correct Answer: Option {correctOptLetter}{correctAnsText ? ` (${correctAnsText})` : ""}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Question Diagram / Image if present */}
                        {item.question_image && (
                          <div
                            onClick={() =>
                              setZoomImage({
                                src: item.question_image,
                                alt: `Question #${idx + 1} Diagram`
                              })
                            }
                            className="group relative mb-4 rounded-xl overflow-hidden border border-amber-400/30 bg-black/50 p-2 flex flex-col items-center justify-center cursor-zoom-in hover:border-amber-400 transition-all"
                          >
                            <img
                              src={item.question_image}
                              alt={`Question #${idx + 1} Diagram`}
                              className="max-h-80 object-contain rounded-lg"
                            />
                            <span className="text-xs text-amber-300 font-bold mt-1.5 flex items-center gap-1">
                              <FiZoomIn className="w-3.5 h-3.5" /> Click diagram to zoom in
                            </span>
                          </div>
                        )}

                        {/* Question text */}
                        <h4 className="text-base font-bold mb-4 leading-snug">{item.question}</h4>

                        {/* Options breakdown */}
                        <div className="space-y-2.5 mb-4">
                          {optionsList.map((opt, optIdx) => {
                            const isStudentSelected = selectedOptIdx === optIdx;
                            const isCorrectOpt = correctOptIdx === optIdx;
                            const optImg = item.option_images && item.option_images[optIdx];

                            let optBorder = isDarkMode ? "border-gray-800 bg-gray-900/40 text-gray-300" : "border-gray-200 bg-white text-gray-800";
                            let badgeColor = "bg-gray-800 text-gray-400 border border-gray-700";

                            if (isCorrectOpt) {
                              optBorder = "border-2 border-emerald-500 bg-emerald-500/20 text-emerald-300 font-bold shadow-md shadow-emerald-500/10";
                              badgeColor = "bg-emerald-500 text-black font-extrabold border-emerald-400";
                            } else if (isStudentSelected && !isCorrectOpt) {
                              optBorder = "border-2 border-red-500 bg-red-500/20 text-red-300 font-bold shadow-md shadow-red-500/10";
                              badgeColor = "bg-red-500 text-white font-extrabold border-red-400";
                            }

                            return (
                              <div
                                key={optIdx}
                                className={`p-3.5 rounded-xl border text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${optBorder}`}
                              >
                                <div className="flex items-center gap-3 flex-1">
                                  <span
                                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0 shadow-sm ${badgeColor}`}
                                  >
                                    {optionLetters[optIdx]}
                                  </span>
                                  <span className="font-medium text-sm leading-snug">{opt}</span>
                                </div>
                                {optImg && (
                                  <div
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setZoomImage({
                                        src: optImg,
                                        alt: `Option ${optionLetters[optIdx]} diagram`
                                      });
                                    }}
                                    className="rounded-lg overflow-hidden border border-gray-700 bg-black/30 p-1 flex flex-col items-center shrink-0 cursor-zoom-in hover:border-amber-400"
                                    title="Click to zoom option diagram"
                                  >
                                    <img src={optImg} alt={`Option ${optionLetters[optIdx]}`} className="max-h-16 object-contain" />
                                    <span className="text-[9px] text-amber-400 mt-0.5 font-bold flex items-center gap-0.5">
                                      <FiZoomIn className="w-2.5 h-2.5" /> Zoom
                                    </span>
                                  </div>
                                )}
                                <div className="text-xs font-bold shrink-0">
                                  {isCorrectOpt && (
                                    <span className="inline-flex items-center gap-1 text-emerald-400 bg-emerald-950/60 px-2.5 py-1 rounded-lg border border-emerald-500/40">
                                      <FiCheckCircle className="w-3.5 h-3.5" />
                                      <span>✓ Correct Solution {isStudentSelected ? "(Your Choice)" : ""}</span>
                                    </span>
                                  )}
                                  {isStudentSelected && !isCorrectOpt && (
                                    <span className="inline-flex items-center gap-1 text-red-400 bg-red-950/60 px-2.5 py-1 rounded-lg border border-red-500/40">
                                      <FiXCircle className="w-3.5 h-3.5" />
                                      <span>✗ Your Answer (Incorrect)</span>
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Educator Explanation */}
                        {item.explanation && (
                          <div className="p-4 rounded-xl bg-black/40 border border-gray-700/60 text-xs leading-relaxed">
                            <strong className="text-amber-400 block mb-1 font-bold">Educator's Solution & Explanation:</strong>
                            <p className="text-gray-300">{item.explanation}</p>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* ============================================================== */}
      {/* SUBMISSION CONFIRMATION MODAL */}
      {/* ============================================================== */}
      <AnimatePresence>
        {showSubmitConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className={`max-w-md w-full rounded-3xl p-8 border shadow-2xl ${isDarkMode ? "bg-gray-900 border-emerald-400/40 text-white" : "bg-white border-emerald-300 text-gray-900"
                }`}
            >
              <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto mb-4 border border-emerald-500/30">
                <FiCheckCircle className="w-9 h-9" />
              </div>

              <h3 className="text-2xl font-black text-center mb-1">Final Submission Confirmation</h3>
              <p className="text-xs text-center text-gray-400 mb-6">
                Please review your assessment summary before submitting.
              </p>

              {/* Status metrics card */}
              <div className="p-4 rounded-2xl bg-black/40 border border-gray-800 mb-6 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-gray-400">Total Questions:</span>
                  <span className="font-bold text-white">{totalQuestions}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400">Answered Questions:</span>
                  <span className="font-bold text-emerald-400">{answeredCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400">Unanswered Questions:</span>
                  <span className={`font-bold ${totalQuestions - answeredCount > 0 ? "text-red-400" : "text-gray-400"}`}>
                    {totalQuestions - answeredCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400">Screen Switches:</span>
                  <span className="font-bold text-amber-400">{tabSwitchCount} / 3</span>
                </div>
              </div>

              {answeredCount < totalQuestions && (
                <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-xs text-amber-300 mb-6 flex items-start gap-2">
                  <FiAlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Warning: You still have <strong>{totalQuestions - answeredCount} unanswered</strong> question(s). Unanswered questions are graded as incorrect.
                  </span>
                </div>
              )}

              <div className="space-y-3">
                <button
                  onClick={handleSubmitTest}
                  disabled={isSubmitting}
                  className="w-full py-4 rounded-xl font-black text-sm bg-gradient-to-r from-emerald-500 to-emerald-400 hover:from-emerald-400 hover:to-emerald-300 text-black shadow-lg shadow-emerald-400/20 flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  {isSubmitting ? (
                    <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <span>Confirm & Final Submit Assessment</span>
                  )}
                </button>

                <button
                  onClick={() => setShowSubmitConfirm(false)}
                  className={`w-full py-3 rounded-xl font-medium text-sm transition-colors ${isDarkMode ? "hover:bg-gray-800 text-gray-400" : "hover:bg-gray-100 text-gray-600"
                    }`}
                >
                  Cancel & Review Questions
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ============================================================== */}
      {/* 50 COINS WON CELEBRATORY POPUP MODAL */}
      {/* ============================================================== */}
      <AnimatePresence>
        {showPassCoinPopup && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ scale: 0.8, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.8, opacity: 0, y: 20 }}
              className={`max-w-md w-full p-8 rounded-3xl border text-center shadow-2xl relative overflow-hidden ${
                isDarkMode ? "bg-gray-900 border-amber-500/50" : "bg-white border-amber-300"
              }`}
            >
              <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-gradient-to-tr from-amber-500 to-yellow-300 flex items-center justify-center text-4xl shadow-lg shadow-amber-500/40">
                🪙
              </div>
              <h3 className="text-2xl font-black mb-1 text-amber-400">
                Congratulations!
              </h3>
              <p className="text-xl font-extrabold mb-3 text-emerald-400">
                You have won 50 coins!
              </p>
              <p className={`text-sm mb-6 ${isDarkMode ? "text-gray-300" : "text-gray-600"}`}>
                You passed the assessment above the passing percentage! <strong>50 coins</strong> have been added to your Redeem balance.
              </p>
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowPassCoinPopup(false)}
                  className="px-8 py-3 rounded-xl font-bold bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white shadow-lg shadow-amber-500/30 transition-all cursor-pointer"
                >
                  Awesome, View Solutions!
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ============================================================== */}
      {/* ANTI-CHEATING WARNING OVERLAY MODAL */}
      {/* ============================================================== */}
      <AnimatePresence>
        {showCheatingWarning && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="max-w-md w-full rounded-3xl p-8 border border-red-500/50 bg-gray-900 text-white shadow-2xl shadow-red-500/30 text-center"
            >
              <div className="w-16 h-16 rounded-2xl bg-red-500/20 text-red-400 flex items-center justify-center mx-auto mb-4 border border-red-500/40">
                <FiAlertTriangle className="w-8 h-8 animate-pulse" />
              </div>

              <span className="text-xs uppercase font-mono tracking-wider font-bold text-red-400 block mb-1">
                Security Alert • Warning #{tabSwitchCount} of 3
              </span>
              <h3 className="text-2xl font-black mb-3">
                {tabSwitchCount >= 3 ? "Final Warning: 3/3 Screen Switches!" : "Screen Switch Detected"}
              </h3>

              <div className="p-3.5 rounded-2xl bg-red-950/60 border border-red-500/40 mb-4 text-xs font-bold text-red-300 leading-relaxed text-left">
                ⚠️ WARNING: Changing screens or switching browser tabs more than 3 times will result in immediate automatic submission of your assessment!
              </div>

              <p className="text-sm text-gray-300 mb-6 leading-relaxed">
                {tabSwitchCount === 1 && (
                  <span>
                    You switched screens <strong>1 time</strong>. You have <strong>2 screen changes remaining</strong> before your test is automatically submitted.
                  </span>
                )}
                {tabSwitchCount === 2 && (
                  <span>
                    You switched screens <strong>2 times</strong>. You have only <strong>1 screen change remaining</strong> before your test is automatically submitted!
                  </span>
                )}
                {tabSwitchCount >= 3 && (
                  <span className="text-amber-300 font-bold">
                    You have reached <strong>3 screen changes</strong>. Any further switch or tab change will trigger immediate auto-submission!
                  </span>
                )}
              </p>

              <button
                onClick={() => setShowCheatingWarning(false)}
                className="w-full py-3.5 rounded-xl font-black text-sm bg-gradient-to-r from-red-500 to-amber-500 hover:from-red-400 hover:to-amber-400 text-black shadow-lg shadow-red-500/25 transition-all cursor-pointer"
              >
                I Understand, Resume Assessment
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── Image Fullscreen & Zoom Lightbox Modal ── */}
      <ImageZoomModal
        isOpen={Boolean(zoomImage)}
        src={zoomImage?.src}
        alt={zoomImage?.alt || "Assessment Diagram"}
        onClose={() => setZoomImage(null)}
      />
    </div>
  );
};

export default TestTaking;

