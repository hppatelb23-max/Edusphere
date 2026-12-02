import axios from "axios";
import { API_BASE_URL, getCookie } from "./api";
import { deleteProctorRecording, clearAllProctorRecordings } from "./proctorRecordingDB";
import {
  dummySampleTests,
  getStoredTests,
  saveCustomTest,
  getRandomQuestionsForTest,
  gradeTestSubmissionLocally,
  getStoredSubmissions,
  saveSubmissionLocally,
  getDeletedTestIds,
  markTestAsDeleted
} from "./dummyTests";

const getActiveEducatorIdentity = (educatorWallet = "", educatorName = "") => {
  const role = localStorage.getItem("role") || "";
  const activeWallet = String(
    educatorWallet ||
    localStorage.getItem("educatorWallet") ||
    localStorage.getItem("adminWallet") ||
    localStorage.getItem("walletAddress") ||
    ""
  ).trim();
  const activeName = String(
    educatorName ||
    localStorage.getItem("educatorName") ||
    localStorage.getItem("name") ||
    (role === "educator" ? localStorage.getItem("username") : "") ||
    ""
  ).trim();
  return { activeWallet, activeName };
};

const getEducatorHeaders = (activeWallet = "", activeName = "") => {
  const token = getCookie("admin");
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(activeWallet ? { "x-wallet-address": activeWallet } : {}),
    ...(activeName ? { "x-educator-name": activeName } : {})
  };
};

export const isTestOwnedByEducator = (test, activeWallet = "", activeName = "") => {
  if (!test) return false;
  const ownerWallet = String(test.author_wallet_id || "").trim().toLowerCase();
  const ownerName = String(test.author_name || "").trim().toLowerCase();
  const myWallet = String(activeWallet || "").trim().toLowerCase();
  const myName = String(activeName || "").trim().toLowerCase();

  if (ownerWallet) {
    return Boolean(myWallet && ownerWallet === myWallet);
  }
  if (ownerName) {
    return Boolean(myName && ownerName === myName);
  }
  return false;
};

export const fetchAllTests = async () => {
  const deletedIds = getDeletedTestIds();
  try {
    const res = await axios.get(`${API_BASE_URL}/tests`, { timeout: 10000 });
    if (res.data?.tests && Array.isArray(res.data.tests) && res.data.tests.length > 0) {
      const backendTests = res.data.tests;
      const backendIds = new Set(backendTests.map(t => String(t._id)));
      const backendTitles = new Set(backendTests.map(t => (t.title || "").trim().toLowerCase()));

      const local = getStoredTests();
      // Only keep local tests that do NOT already exist on backend by ID or Title
      const uniqueLocal = local.filter(t => 
        !backendIds.has(String(t._id)) && 
        !backendTitles.has((t.title || "").trim().toLowerCase())
      );

      const combined = [...backendTests, ...uniqueLocal];
      return combined.filter(t => !deletedIds.has(String(t._id)) && !deletedIds.has(t._id));
    }
  } catch (err) {
    console.warn("Backend /tests not reachable, using offline question banks:", err.message);
  }
  return getStoredTests().filter(t => !deletedIds.has(String(t._id)) && !deletedIds.has(t._id));
};

export const fetchTestById = async (id, randomize = false, studentWallet = "", studentName = "") => {
  try {
    const params = new URLSearchParams({ randomize: String(randomize) });
    if (studentWallet) params.append("student_wallet", studentWallet);
    if (studentName) params.append("student_name", studentName);
    const res = await axios.get(`${API_BASE_URL}/tests/${id}?${params.toString()}`, { timeout: 10000 });
    if (res.data?.test) {
      return res.data.test;
    }
  } catch (err) {
    console.warn(`Backend /tests/${id} not reachable, searching local store:`, err.message);
  }

  const all = getStoredTests();
  const found = all.find(t => String(t._id) === String(id)) || all[0];
  if (!found) return null;

  if (randomize) {
    const sampleQuestions = getRandomQuestionsForTest(found, found.pick_random_count || 5);
    return {
      ...found,
      questions: sampleQuestions
    };
  }
  return found;
};

export const createNewTest = async (testData) => {
  try {
    const res = await axios.post(`${API_BASE_URL}/tests/create`, testData, {
      headers: { "Content-Type": "application/json" },
      timeout: 30000  // 30s — base64 image payloads can be large
    });
    if (res.status === 201 && res.data?.test) {
      // Backend succeeded: save ONLY the single authoritative backend test to local cache
      saveCustomTest(res.data.test);
      return { success: true, test: res.data.test, message: res.data.message };
    }
  } catch (err) {
    console.warn("Backend create test failed or offline, saving to local storage:", err.message);
  }

  // Offline fallback only: save locally if backend is unreachable
  const saved = saveCustomTest(testData);
  return {
    success: true,
    test: saved,
    message: "Test successfully created and saved to question bank!"
  };
};

export const submitTestAnswers = async (submissionData) => {
  const { test_id, student_wallet_id, answers } = submissionData;
  try {
    const res = await axios.post(`${API_BASE_URL}/tests/submit`, submissionData, {
      headers: { "Content-Type": "application/json" },
      timeout: 5000
    });
    if (res.status === 200 && res.data?.result) {
      const localTests = getStoredTests();
      const matchedTest = localTests.find(
        (t) =>
          (test_id && String(t._id) === String(test_id)) ||
          (res.data.result.test_title && String(t.title || "").trim().toLowerCase() === String(res.data.result.test_title).trim().toLowerCase())
      );
      // Save locally too so educator gradebook updates immediately
      saveSubmissionLocally({
        test_id: test_id,
        test_title: res.data.result.test_title,
        author_wallet_id: res.data.result.author_wallet_id || submissionData.author_wallet_id || matchedTest?.author_wallet_id || "",
        author_name: res.data.result.author_name || submissionData.author_name || matchedTest?.author_name || "",
        student_wallet_id: student_wallet_id,
        student_name: submissionData.student_name || "",
        score_percentage: res.data.result.score_percentage,
        correct_answers: res.data.result.correct_answers,
        wrong_answers: res.data.result.wrong_answers,
        total_questions: res.data.result.total_questions,
        passed: res.data.result.passed,
        passing_score: res.data.result.passing_score,
        recording_id: submissionData.recording_id || res.data.result.recording_id || "",
        recording_id_part1: submissionData.recording_id_part1 || res.data.result.recording_id_part1 || "",
        recording_id_part2: submissionData.recording_id_part2 || res.data.result.recording_id_part2 || "",
        has_interruption: Boolean(submissionData.has_interruption || submissionData.recording_id_part1),
        proctor_logs: submissionData.proctor_logs || res.data.result.proctor_logs || [],
        detailed_review: res.data.result.detailed_review
      });
      return { success: true, result: res.data.result };
    }
  } catch (err) {
    if (err.response) {
      return {
        success: false,
        alreadyAttempted: err.response.status === 403,
        error: err.response?.data?.error || "Failed to submit assessment."
      };
    }
    console.warn("Backend submit test failed, grading offline:", err.message);
  }

  // Offline grading
  const all = getStoredTests();
  const test = all.find(t => String(t._id) === String(test_id));
  if (test) {
    const localResult = gradeTestSubmissionLocally(test, answers, student_wallet_id);
    // Enrich local result with recording and proctor logs
    localResult.recording_id = submissionData.recording_id || "";
    localResult.recording_id_part1 = submissionData.recording_id_part1 || "";
    localResult.recording_id_part2 = submissionData.recording_id_part2 || "";
    localResult.has_interruption = Boolean(submissionData.has_interruption || submissionData.recording_id_part1);
    localResult.proctor_logs = submissionData.proctor_logs || [];
    localResult.student_name = submissionData.student_name || "";
    saveSubmissionLocally(localResult);
    return { success: true, result: localResult };
  }

  return { success: false, error: "Unable to find test to evaluate answers." };
};

export const fetchMySubmissions = async (studentWallet, studentName) => {
  const currentName =
    studentName ||
    localStorage.getItem("username") ||
    localStorage.getItem("studentName") ||
    localStorage.getItem("name") ||
    "";

  let backendSubmissions = [];
  try {
    const params = new URLSearchParams();
    if (studentWallet) params.append("student_wallet", studentWallet);
    if (currentName) params.append("student_name", currentName);
    const queryStr = params.toString() ? `?${params.toString()}` : "";
    const res = await axios.get(`${API_BASE_URL}/tests/submissions/my${queryStr}`, { timeout: 4000 });
    if (res.data?.submissions && Array.isArray(res.data.submissions)) {
      backendSubmissions = res.data.submissions;
    }
  } catch (err) {
    console.warn("Backend /submissions/my not reachable, using local storage:", err.message);
  }

  // Get local stored submissions on this browser
  const local = getStoredSubmissions();

  // Combine backend + local submissions, deduplicating by ID
  const combined = [...backendSubmissions];
  const seenIds = new Set(backendSubmissions.map((s) => String(s.submission_id || s._id)));

  local.forEach((s) => {
    const sId = String(s.submission_id || s._id);
    if (seenIds.has(sId)) return;

    let isMatch = true;
    if (studentWallet) {
      const matchWallet =
        s.student_wallet_id && s.student_wallet_id.toLowerCase() === studentWallet.toLowerCase();
      const matchName =
        currentName &&
        s.student_name &&
        s.student_name.trim().toLowerCase() === currentName.trim().toLowerCase();
      isMatch = matchWallet || matchName;
    } else if (currentName) {
      isMatch =
        s.student_name &&
        s.student_name.trim().toLowerCase() === currentName.trim().toLowerCase();
    }

    if (isMatch) {
      combined.push(s);
      seenIds.add(sId);
    }
  });

  // Detect any scheduled assessments whose deadline has passed and student missed
  try {
    const allTests = await fetchAllTests();
    const now = new Date();
    const submittedTestIds = new Set(combined.map((s) => String(s.test_id)));

    (allTests || []).forEach((t) => {
      if (t.test_type === "scheduled" && t.schedule_end && new Date(t.schedule_end) < now) {
        if (!submittedTestIds.has(String(t._id))) {
          combined.push({
            submission_id: `missed_${t._id}`,
            test_id: t._id,
            test_title: t.title,
            author_name: t.author_name || "Faculty",
            student_wallet_id: studentWallet || "",
            student_name: currentName || "",
            score_percentage: 0,
            correct_answers: 0,
            wrong_answers: 0,
            total_questions: t.questions?.length || 0,
            passed: false,
            is_missed: true,
            status: "Missed / Window Expired",
            passing_score: t.passing_score || 60,
            schedule_start: t.schedule_start,
            schedule_end: t.schedule_end,
            submitted_at: t.schedule_end,
            detailed_review: []
          });
          submittedTestIds.add(String(t._id));
        }
      }
    });
  } catch (e) {
    console.warn("Error augmenting missed tests:", e);
  }

  // Sort latest submissions first
  combined.sort((a, b) => new Date(b.submitted_at || 0) - new Date(a.submitted_at || 0));
  return combined;
};

export const fetchEducatorSubmissions = async (educatorWallet, educatorName = "") => {
  const { activeWallet, activeName } = getActiveEducatorIdentity(educatorWallet, educatorName);
  if (!activeWallet && !activeName) {
    return [];
  }

  let backendSubmissions = [];
  try {
    const res = await axios.get(`${API_BASE_URL}/tests/submissions/all`, {
      params: {
        ...(activeWallet ? { educator_wallet: activeWallet } : {}),
        ...(activeName ? { educator_name: activeName } : {})
      },
      headers: getEducatorHeaders(activeWallet, activeName),
      timeout: 5000
    });
    if (res.data?.submissions && Array.isArray(res.data.submissions)) {
      backendSubmissions = res.data.submissions;
    }
  } catch (err) {
    console.warn("Backend submissions failed, loading local gradebook:", err.message);
  }

  let allKnownTests = [];
  try {
    allKnownTests = await fetchAllTests();
  } catch (e) {
    allKnownTests = getStoredTests();
  }

  const testsById = new Map();
  const testsByTitle = new Map();
  (allKnownTests || []).forEach((t) => {
    if (!t) return;
    if (t._id) testsById.set(String(t._id), t);
    if (t.title) testsByTitle.set(String(t.title).trim().toLowerCase(), t);
  });

  const isSubmissionFromMyTest = (sub) => {
    if (!sub) return false;
    if (sub.author_wallet_id) {
      return isTestOwnedByEducator(sub, activeWallet, activeName);
    }
    const matchedTest =
      (sub.test_id && testsById.get(String(sub.test_id))) ||
      (sub.test_title && testsByTitle.get(String(sub.test_title).trim().toLowerCase()));
    if (matchedTest) {
      return isTestOwnedByEducator(matchedTest, activeWallet, activeName);
    }
    return isTestOwnedByEducator(sub, activeWallet, activeName);
  };

  // Merge with local submissions, strictly filtering to ONLY tests created by this educator
  const local = getStoredSubmissions();
  const seenSubIds = new Set();
  const seenRecIds = new Set();
  const seenComposite = new Set();
  const deduplicated = [];

  const addUnique = (s) => {
    if (!s || !isSubmissionFromMyTest(s)) return;
    const subId = String(s.submission_id || s._id || "").trim();
    const recId = s.recording_id ? String(s.recording_id).trim() : "";
    const testId = String(s.test_id || s.test_title || "").trim();
    const studentWallet = String(s.student_wallet_id || "").toLowerCase().trim();
    const studentName = String(s.student_name || "").toLowerCase().trim();
    const score = String(s.score_percentage ?? "");
    const timeBucket = Math.floor(new Date(s.submitted_at || Date.now()).getTime() / 180000);
    const compositeKey = `${testId}_${studentWallet || studentName}_${score}_${timeBucket}`;

    if (subId && seenSubIds.has(subId)) return;
    if (recId && seenRecIds.has(recId)) return;
    if (compositeKey && seenComposite.has(compositeKey)) return;

    if (subId) seenSubIds.add(subId);
    if (recId) seenRecIds.add(recId);
    if (compositeKey) seenComposite.add(compositeKey);
    deduplicated.push(s);
  };

  // Process backend submissions first (authoritative)
  backendSubmissions.forEach(addUnique);
  // Then merge any purely offline local submissions for tests created by this educator
  local.forEach(addUnique);

  return deduplicated;
};


export const deleteTest = async (testId, educatorWallet, educatorName = "") => {
  const activeWallet = String(
    educatorWallet ||
    localStorage.getItem("educatorWallet") ||
    localStorage.getItem("adminWallet") ||
    localStorage.getItem("walletAddress") ||
    ""
  ).trim();
  const activeName = String(
    educatorName ||
    localStorage.getItem("educatorName") ||
    localStorage.getItem("name") ||
    (localStorage.getItem("role") === "educator" ? localStorage.getItem("username") : "") ||
    ""
  ).trim();

  // Verify ownership against locally cached tests before mutating local state
  try {
    const localTests = getStoredTests();
    const matchedLocal = localTests.find((t) => String(t._id) === String(testId));
    if (matchedLocal) {
      const ownerWallet = String(matchedLocal.author_wallet_id || "").trim().toLowerCase();
      const ownerName = String(matchedLocal.author_name || "").trim().toLowerCase();
      const isLocalOwner = ownerWallet
        ? Boolean(activeWallet && ownerWallet === activeWallet.toLowerCase())
        : Boolean(ownerName && activeName && ownerName === activeName.toLowerCase());
      if (!isLocalOwner) {
        return {
          success: false,
          unauthorized: true,
          error: "Access denied: Only the educator account that created this test can delete it."
        };
      }
    }
  } catch (e) {}

  try {
    const token = getCookie("admin");
    const res = await axios.delete(`${API_BASE_URL}/tests/${testId}`, {
      data: { educator_wallet: activeWallet, educator_name: activeName },
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(activeWallet ? { "x-wallet-address": activeWallet } : {}),
        ...(activeName ? { "x-educator-name": activeName } : {})
      },
      timeout: 5000
    });
    if (res.status === 200) {
      markTestAsDeleted(testId);
      return { success: true };
    }
  } catch (err) {
    if (err.response) {
      const msg =
        err.response?.data?.error ||
        (err.response.status === 403 || err.response.status === 401
          ? "Access denied: Only the educator account that created this test can delete it."
          : "Failed to delete test.");
      return {
        success: false,
        unauthorized: err.response.status === 403 || err.response.status === 401,
        error: msg
      };
    }

    // Pure offline fallback: only delete locally if test exists locally and belongs to this educator
    try {
      const localTests = getStoredTests();
      const matchedLocal = localTests.find((t) => String(t._id) === String(testId));
      if (matchedLocal) {
        const ownerWallet = String(matchedLocal.author_wallet_id || "").trim().toLowerCase();
        const ownerName = String(matchedLocal.author_name || "").trim().toLowerCase();
        const isLocalOwner = ownerWallet
          ? Boolean(activeWallet && ownerWallet === activeWallet.toLowerCase())
          : Boolean(ownerName && activeName && ownerName === activeName.toLowerCase());
        if (isLocalOwner) {
          markTestAsDeleted(testId);
          return { success: true, offlineOnly: true };
        }
      }
    } catch (e) {}

    return {
      success: false,
      error: "Unable to verify ownership with server. Please try again when connected."
    };
  }
  return { success: false, error: "Failed to delete test." };
};

const LOCAL_STORAGE_SUBMISSIONS_KEY = "edusphere_test_submissions_v1";

/**
 * Delete a single student's submission record and associated proctor recording
 */
export const deleteStudentSubmission = async (submissionId, recordingId, educatorWallet = "", educatorName = "") => {
  const { activeWallet, activeName } = getActiveEducatorIdentity(educatorWallet, educatorName);

  // 1. Delete webcam video recording from IndexedDB/memory
  if (recordingId) {
    try {
      await deleteProctorRecording(recordingId);
    } catch (e) {
      console.warn("Failed to delete recording:", e);
    }
  }

  // 2. Remove from browser localStorage
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_SUBMISSIONS_KEY) || "[]";
    const parsed = JSON.parse(raw);
    const updated = parsed.filter(
      (s) => String(s.submission_id || s._id) !== String(submissionId)
    );
    localStorage.setItem(LOCAL_STORAGE_SUBMISSIONS_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn("Failed to delete local submission:", err);
  }

  // 3. Delete from backend if running
  try {
    const res = await axios.delete(`${API_BASE_URL}/tests/submissions/${submissionId}`, {
      data: { educator_wallet: activeWallet, educator_name: activeName },
      headers: getEducatorHeaders(activeWallet, activeName),
      timeout: 4000
    });
    return { success: true, message: res.data?.message || "Record deleted." };
  } catch (err) {
    console.warn("Backend submission delete failed (handled locally):", err.message);
    return { success: true, message: "Record deleted from local history." };
  }
};

/**
 * Delete only the video recording for a submission, keeping the score history intact
 */
export const deleteStudentRecordingOnly = async (submissionId, recordingId, educatorWallet = "", educatorName = "") => {
  const { activeWallet, activeName } = getActiveEducatorIdentity(educatorWallet, educatorName);

  if (recordingId) {
    try {
      await deleteProctorRecording(recordingId);
    } catch (e) {
      console.warn("Failed to delete proctor recording:", e);
    }
  }

  // Update in localStorage
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_SUBMISSIONS_KEY) || "[]";
    const parsed = JSON.parse(raw);
    const updated = parsed.map((s) => {
      if (String(s.submission_id || s._id) === String(submissionId)) {
        return { ...s, recording_id: "" };
      }
      return s;
    });
    localStorage.setItem(LOCAL_STORAGE_SUBMISSIONS_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn("Failed to update local submission:", err);
  }

  // Update in backend
  try {
    const res = await axios.delete(`${API_BASE_URL}/tests/submissions/recording/${submissionId}`, {
      data: { educator_wallet: activeWallet, educator_name: activeName },
      headers: getEducatorHeaders(activeWallet, activeName),
      timeout: 4000
    });
    return { success: true, message: res.data?.message || "Recording removed." };
  } catch (err) {
    console.warn("Backend recording delete failed:", err.message);
    return { success: true, message: "Recording removed." };
  }
};

/**
 * Clear all submissions history and recordings ONLY for tests created by this educator
 */
export const clearAllStudentSubmissions = async (educatorWallet, educatorName = "") => {
  const { activeWallet, activeName } = getActiveEducatorIdentity(educatorWallet, educatorName);
  const ownedTests = getStoredTests().filter((t) => isTestOwnedByEducator(t, activeWallet, activeName));
  const ownedTestIds = new Set(ownedTests.map((t) => String(t._id)));
  const ownedTestTitles = new Set(ownedTests.map((t) => String(t.title || "").trim().toLowerCase()));

  // 1. Wipe local storage submissions ONLY belonging to this educator's tests
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_SUBMISSIONS_KEY) || "[]";
    const parsed = JSON.parse(raw);
    const remaining = [];
    for (const s of parsed) {
      if (!s) continue;
      const isMine =
        (s.author_wallet_id && isTestOwnedByEducator(s, activeWallet, activeName)) ||
        (s.test_id && ownedTestIds.has(String(s.test_id))) ||
        (s.test_title && ownedTestTitles.has(String(s.test_title).trim().toLowerCase()));
      if (isMine) {
        if (s.recording_id) {
          try { await deleteProctorRecording(s.recording_id); } catch (e) {}
        }
      } else {
        remaining.push(s);
      }
    }
    localStorage.setItem(LOCAL_STORAGE_SUBMISSIONS_KEY, JSON.stringify(remaining));
  } catch (err) {
    console.warn("Failed to clear local submissions:", err);
  }

  // 2. Clear backend submissions for this educator's tests only
  try {
    const res = await axios.post(
      `${API_BASE_URL}/tests/submissions/clear`,
      { educator_wallet: activeWallet, educator_name: activeName },
      { headers: getEducatorHeaders(activeWallet, activeName), timeout: 4000 }
    );
    return { success: true, message: res.data?.message || "All records cleared." };
  } catch (err) {
    console.warn("Backend clear failed (handled locally):", err.message);
    return { success: true, message: "All history cleared." };
  }
};

