// export default RoleSelection;
import React from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useTheme } from "./Themecontext";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faSun, faMoon, faChalkboardTeacher, faUserGraduate } from "@fortawesome/free-solid-svg-icons";
import { useThemeStore } from "../store/themeStore";
import { deleteCookie } from "../utils/api";


const RoleSelection = () => {
  const navigate = useNavigate();
  const isDarkMode = useThemeStore((state) => state.isDarkMode);

  const handleRoleSelection = (role) => {
    localStorage.setItem("role", role);
    if (role === "student") {
      deleteCookie("admin");
      deleteCookie("adminWallet");
      localStorage.removeItem("admin");
      localStorage.removeItem("educatorName");
      localStorage.removeItem("educatorWallet");
      localStorage.removeItem("adminWallet");
      localStorage.removeItem("educator_transactions");
      localStorage.removeItem("educator_purchases");
    } else {
      deleteCookie("user");
      localStorage.removeItem("user");
      localStorage.removeItem("studentName");
      localStorage.removeItem("student_transactions");
    }
    navigate(role === "student" ? "/studenthome" : "/educatorhome");
  };

  const cardVariants = {
    hidden: { opacity: 0, y: -50 },
    visible: { opacity: 1, y: 0, transition: { type: "spring", duration: 0.8 } },
    hover: { scale: 1.05, transition: { duration: 0.3 } },
    tap: { scale: 0.95 }
  };

  return (
    <div
      className={`flex flex-col justify-center items-center min-h-screen px-4 relative overflow-hidden transition-colors duration-300 ${
        isDarkMode
          ? "bg-gradient-to-br from-gray-950 via-gray-900 to-black text-white"
          : "bg-transparent text-slate-900"
      }`}
    >
      {/* Animated Background Elements */}
      <motion.div
        className="absolute -top-32 -left-32 w-64 h-64 bg-gradient-to-r from-amber-400 to-orange-300 rounded-full blur-3xl opacity-20"
        animate={{
          x: [0, 100, 0],
          y: [0, 50, 0],
          rotate: [0, 180, 360]
        }}
        transition={{ duration: 15, repeat: Infinity, ease: "linear" }}
      />
      
     

      {/* Header Section */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="flex  items-center gap-4 mb-4 z-10"
      >
        <img
          src="/images/Edusphere logo.png"
          alt="Edusphere Logo"
          className="w-20 h-18 mb-4 drop-shadow-lg"
        />
        <h1 className={`text-5xl font-bold ${isDarkMode ? "bg-gradient-to-r from-amber-500 to-orange-400 bg-clip-text text-transparent" : "light-gradient-text font-black"}`}>
          Edusphere
        </h1>
       </motion.div>
        <p className={`mt-2 text-lg text-center mb-8 z-10 ${isDarkMode ? "text-gray-300" : "text-slate-600 font-medium"}`}>
          Select your role to begin the transformative learning experience
        </p>

      {/* Cards Container */}
      <div className="flex flex-wrap justify-center gap-12 mb-18 w-full max-w-6xl px-4 z-10">
        {/* Educator Card */}
        <motion.div
          className={`w-96 p-8 rounded-3xl shadow-2xl backdrop-blur-lg ${
            isDarkMode
              ? "bg-gray-900/90 border border-gray-700 text-white"
              : "light-glass-card text-slate-900"
          }`}
          variants={cardVariants}
          initial="hidden"
          animate="visible"
          whileHover="hover"
          whileTap="tap"
        >
          <div className="flex flex-col items-center">
            <div className="w-full aspect-video mb-6 rounded-2xl overflow-hidden relative group">
              <img
                src="/images/educator.jpg"
                alt="Educator"
                className="w-full h-full object-cover transform group-hover:scale-105 transition-transform"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
              <FontAwesomeIcon
                icon={faChalkboardTeacher}
                className="absolute bottom-4 left-4 text-3xl text-amber-400"
              />
            </div>
            <h2 className={`text-2xl font-bold mb-3 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
              Educator
            </h2>
            <p className={`text-center mb-6 text-sm leading-relaxed ${isDarkMode ? "text-gray-300" : "text-slate-600"}`}>
              Empower learners with your expertise. Create, guide, and inspire in our
              decentralized educational ecosystem.
            </p>
            <motion.button
              className={`w-full py-3 rounded-xl font-semibold transition-all ${
                isDarkMode
                  ? "bg-gradient-to-r from-amber-500 to-orange-400 text-black hover:shadow-lg hover:shadow-amber-500/20"
                  : "bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500 text-white shadow-lg shadow-amber-500/25 light-btn-shimmer"
              }`}
              whileTap={{ scale: 0.98 }}
              onClick={() => handleRoleSelection("educator")}
            >
              Continue as Educator
            </motion.button>
          </div>
        </motion.div>

        {/* Student Card */}
        <motion.div
          className={`w-96 p-8 rounded-3xl shadow-2xl backdrop-blur-lg ${
            isDarkMode
              ? "bg-gray-900/90 border border-gray-700 text-white"
              : "light-glass-card text-slate-900"
          }`}
          variants={cardVariants}
          initial="hidden"
          animate="visible"
          whileHover="hover"
          whileTap="tap"
        >
          <div className="flex flex-col items-center">
            <div className="w-full aspect-video mb-6 rounded-2xl overflow-hidden relative group">
              <img
                src="/images/student.jpg"
                alt="Student"
                className="w-full h-full object-cover transform group-hover:scale-105 transition-transform"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
              <FontAwesomeIcon
                icon={faUserGraduate}
                className="absolute bottom-4 left-4 text-3xl text-amber-400"
              />
            </div>
            <h2 className={`text-2xl font-bold mb-3 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
              Student
            </h2>
            <p className={`text-center mb-6 text-sm leading-relaxed ${isDarkMode ? "text-gray-300" : "text-slate-600"}`}>
              Embark on your learning journey. Access verified courses, build your
              decentralized portfolio, and grow with peers.
            </p>
            <motion.button
              className={`w-full py-3 rounded-xl font-semibold transition-all ${
                isDarkMode
                  ? "bg-gradient-to-r from-amber-500 to-orange-400 text-black hover:shadow-lg hover:shadow-amber-500/20"
                  : "bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500 text-white shadow-lg shadow-amber-500/25 light-btn-shimmer"
              }`}
              whileTap={{ scale: 0.98 }}
              onClick={() => handleRoleSelection("student")}
            >
              Continue as Student
            </motion.button>
          </div>
        </motion.div>
      </div>

      {/* Additional Decorative Elements */}
      <div className="absolute bottom-0 left-0 w-full h-32 bg-gradient-to-t from-amber-500/10 to-transparent z-0" />
    </div>
  );
};

export default RoleSelection;