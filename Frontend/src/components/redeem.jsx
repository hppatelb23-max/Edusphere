import React, { useState, useEffect, useRef, useContext } from "react";
import { useTheme } from "next-themes";
import { Link, Navigate } from "react-router-dom";
import { CourseContext, CourseProvider } from "./context"
import { FiUser, FiDollarSign, FiBook, FiGift, FiCopy, FiDownload, FiCheckCircle, FiX } from "react-icons/fi";
import { motion, AnimatePresence } from 'framer-motion';
import { useWallet } from "../context/WalletProvider";
import { useThemeStore } from "../store/themeStore";
import axios from "axios";
import { contractAbi, contractAddress } from "../utils/constants";
import { useWriteContract, useAccount } from 'wagmi'
import { toast } from 'react-toastify'
import { API_BASE_URL, getCookie } from "../utils/api";
import ThreeLineMenu, { downloadCoinRedemptionReceipt } from "./ThreeLineMenu";

const RedeemPage = () => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const { theme, setTheme } = useTheme();
  const isDarkMode = useThemeStore((state) => state.isDarkMode);
  const setIsDarkMode = useThemeStore((state) => state.setIsDarkMode);
  const [account, setAccount] = useState(null);
  const { walletAddress, walletConnected, connectWallet } = useWallet();
  const [coins, setCoins] = useState(() => {
    const saved = localStorage.getItem("student_coins");
    return saved !== null && saved !== undefined ? Number(saved) : 500;
  });
  const [latestReceipt, setLatestReceipt] = useState(null);
  const [isRedeeming, setIsRedeeming] = useState(false);
  const {
    redeemCoins,
  } = useContext(CourseContext);

  const { writeContract, writeContractAsync } = useWriteContract()
  const { address } = useAccount()

  const dropdownRef = useRef(null);
  const isEducator = localStorage.getItem("role") === "educator";

  if (isEducator) {
    return <Navigate to="/educatorhome" replace />;
  }

  useEffect(() => {
    const fetchCoins = async () => {
      try {
        const token = getCookie("user");
        if (!token) return;

        const response = await axios.get(`${API_BASE_URL}/user/redeem`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (response.status === 200 && response.data?.coins !== undefined) {
          setCoins(response.data.coins);
          localStorage.setItem("student_coins", String(response.data.coins));
        }
      } catch (error) {
        console.warn("Error fetching coins:", error);
      }
    };

    fetchCoins();
  }, []);

  const handleWalletClick = async (offer) => {
    const reqcoins = Number(typeof offer === "object" ? offer.coinsRequired : offer);
    const ethReward = Number(typeof offer === "object" ? offer.ethers : 0);
    if (isRedeeming) return;

    try {
      const token = getCookie("user");
      if (!token) {
        toast.error("Please add your Student details first");
        return;
      }

      const response = await axios.get(`${API_BASE_URL}/user/redeem`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (response.status === 200) {
        const usercoins = Number(response.data.coins ?? 0);
        if (usercoins < reqcoins) {
          toast.info("You don't have enough coins to redeem this offer");
        } else {
          const choice = confirm(`Are you sure you want to redeem ${reqcoins} coins for ${ethReward} ETH?`);
          if (choice) {
            setIsRedeeming(true);
            let txHash = "";
            try {
              if (writeContractAsync) {
                txHash = await writeContractAsync({
                  abi: contractAbi,
                  address: contractAddress,
                  functionName: 'redeem',
                  args: [reqcoins, address || walletAddress],
                });
              }
            } catch (error) {
              console.warn("Error calling redeemCoins:", error);
            }

            const newcoins = usercoins - reqcoins;
            const activeWallet = walletAddress || localStorage.getItem("walletAddress") || localStorage.getItem("studentWallet") || getCookie("walletAddress") || "";
            const activeName = localStorage.getItem("studentName") || localStorage.getItem("name") || localStorage.getItem("username") || "Student";

            const resPost = await axios.post(`${API_BASE_URL}/user/redeem`, {
              coins: newcoins,
              coins_redeemed: reqcoins,
              ethers_reward: ethReward,
              blockchain_hash: typeof txHash === "string" && txHash ? txHash : undefined,
              student_wallet: activeWallet,
              student_name: activeName
            }, {
              headers: {
                Authorization: `Bearer ${token}`,
              },
            });

            if (resPost.status === 200) {
              const updatedCoins = resPost.data?.coins !== undefined ? Number(resPost.data.coins) : newcoins;
              setCoins(updatedCoins);
              localStorage.setItem("student_coins", String(updatedCoins));

              const nowIso = new Date().toISOString();
              const backendTx = resPost.data?.transaction;
              const invoiceNo =
                resPost.data?.receipt?.invoice_no ||
                backendTx?.invoice_no ||
                `EDURED-${Date.now().toString().slice(-6)}`;
              const txAddress =
                resPost.data?.receipt?.transaction_address ||
                backendTx?.transaction_address ||
                (typeof txHash === "string" && txHash) ||
                `REDEEM-${Date.now()}`;

              const txForLocalHistory = {
                _id: backendTx?._id || `local_redeem_${Date.now()}`,
                account_role: "student",
                role: "Student",
                type: "coin_redeem",
                transaction_type: "coin_redeem",
                student_name: activeName,
                student_wallet: activeWallet,
                educator_name: "Edusphere Rewards Treasury",
                course_title: `Coin Redemption (${reqcoins} Coins -> ${ethReward} ETH)`,
                coins_redeemed: reqcoins,
                remaining_coins: updatedCoins,
                amount: ethReward,
                currency: "ETH",
                payment_method: `Coins Redeemed (${reqcoins} Coins)`,
                invoice_no: invoiceNo,
                transaction_address: txAddress,
                blockchain_hash: resPost.data?.receipt?.blockchain_hash || backendTx?.blockchain_hash || txAddress,
                status: "SUCCESS",
                purchased_date: backendTx?.purchased_date || nowIso,
                timestamp: Date.now()
              };

              try {
                const existing = JSON.parse(localStorage.getItem("student_transactions") || "[]");
                const filtered = existing.filter(
                  (t) => t && t.transaction_address !== txForLocalHistory.transaction_address
                );
                filtered.unshift(txForLocalHistory);
                localStorage.setItem("student_transactions", JSON.stringify(filtered));
              } catch (e) {}

              try {
                window.dispatchEvent(new CustomEvent("edusphere_transaction_created", {
                  detail: { transaction: txForLocalHistory }
                }));
              } catch (e) {}

              const receiptPayload = resPost.data?.receipt || {
                type: "COIN_REDEMPTION_RECEIPT",
                invoice_no: invoiceNo,
                transaction_address: txAddress,
                blockchain_hash: txForLocalHistory.blockchain_hash,
                student_name: activeName,
                student_wallet: activeWallet,
                coins_redeemed: reqcoins,
                remaining_coins: updatedCoins,
                ethers_reward: ethReward,
                amount: ethReward,
                currency: "ETH",
                status: "SUCCESS",
                date: new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true })
              };

              setLatestReceipt({
                ...receiptPayload,
                date: new Date(receiptPayload.date || Date.now()).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true })
              });

              toast.success("Offer redeemed! Receipt generated and added to Transaction History.");
            } else {
              toast.error(resPost.data.error);
            }
          }
        }
      }
    } catch (error) {
      console.error("Error redeeming:", error);
      toast.error(error.response?.data?.error || "Error during redemption");
    } finally {
      setIsRedeeming(false);
    }
  };

  const copyToClipboard = () => {
    navigator.clipboard.writeText(walletAddress);
    alert("Wallet address copied to clipboard!");
  };

  const toggleDropdown = () => {
    setDropdownOpen(!dropdownOpen);
  };

  const handleClickOutside = (event) => {
    if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
      setDropdownOpen(false);
    }
  };

  useEffect(() => {
    document.addEventListener("click", handleClickOutside);
    return () => {
      document.removeEventListener("click", handleClickOutside);
    };
  }, []);

  const toggleTheme = () => {
    setIsDarkMode(!isDarkMode);
    setTheme(isDarkMode ? "light" : "dark");
  };

  // Toggle between dark and light modes
  const toggleisDarkMode = () => {
    setIsDarkMode(!isDarkMode);
    if (!isDarkMode) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  };

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);


  const offers = [
    { coinsRequired: 20, ethers: '0.01' },
    { coinsRequired: 200, ethers: '0.01' },
    { coinsRequired: 500, ethers: '0.025' },
    { coinsRequired: 1000, ethers: '0.05' },
    { coinsRequired: 2000, ethers: '0.1' },
    { coinsRequired: 1500, ethers: '0.075' },
    { coinsRequired: 100, ethers: '0.005' },
    { coinsRequired: 1800, ethers: '0.09' },
    { coinsRequired: 2000, ethers: '0.1' },
    { coinsRequired: 400, ethers: '0.02' },
  ];

  return (
    <div
      className={`min-h-screen ${isDarkMode
        ? "bg-gradient-to-r from-black to-gray-700 text-gold"
        : "bg-transparent text-slate-900"
        } transition-colors duration-300`}
    >
      {/* Navbar */}
      <nav className={`flex justify-between items-center p-6 sticky top-0 z-40 ${isDarkMode ? "" : "bg-white/80 backdrop-blur-xl border-b border-amber-200/60 shadow-sm"
        }`}>
        <div className="flex items-center space-x-2">

          <img src="/images/Edusphere logo.png" alt="Logo" className="w-12 h-12 rounded-full shadow-lg" />

          <h1 className={`text-4xl font-bold ${isDarkMode ? "" : "light-gradient-text font-extrabold"}`}>Edusphere</h1>
        </div>
        <div className="flex items-center space-x-8">
          <div className="flex space-x-8">
            <Link to={isEducator ? "/educatorhome" : "/studenthome"} className={`group relative text-lg font-medium transition-colors ${isDarkMode ? "hover:text-amber-500" : "text-slate-700 hover:text-amber-600 font-semibold"}`}>
              Home
              <span className="absolute -bottom-1 left-0 w-0 h-0.5 bg-amber-500 group-hover:w-full transition-all duration-300"></span>
            </Link>
            <Link to="/courses" className={`group relative text-lg font-medium transition-colors ${isDarkMode ? "hover:text-amber-500" : "text-slate-700 hover:text-amber-600 font-semibold"}`}>
              Courses
              <span className="absolute -bottom-1 left-0 w-0 h-0.5 bg-amber-500 group-hover:w-full transition-all duration-300"></span>
            </Link>
            {!isEducator && (
              <Link to="/contest" className={`group relative text-lg font-medium transition-colors ${isDarkMode ? "hover:text-amber-500" : "text-slate-700 hover:text-amber-600 font-semibold"}`}>
                Contest
                <span className="absolute -bottom-1 left-0 w-0 h-0.5 bg-amber-500 group-hover:w-full transition-all duration-300"></span>
              </Link>
            )}
          </div>

          {/* Wallet Button */}
          <motion.button

            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            className={`flex items-center gap-2 px-4 py-2 rounded-full ${walletConnected ?
              (isDarkMode ? 'bg-emerald-500/20 text-emerald-600' : 'bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold shadow-sm') :
              'bg-amber-400 hover:bg-amber-600 text-white light-btn-shimmer'
              } transition-colors`}
            onClick={walletConnected ? handleWalletClick : connectWallet}
          >
            {walletConnected ? (
              <>
                <span className="hidden sm:inline">
                  {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
                </span>
                <FiCopy
                  className="hover:text-amber-400 transition-colors"
                  onClick={copyToClipboard}
                  data-tooltip-id="copy-tooltip"
                />
              </>
            ) : (
              <>
                <span>Connect Wallet</span>
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M10 2a1 1 0 011 1v1.323l3.954.99a1 1 0 01.686.828L15.667 8H17a1 1 0 110 2h-1.333l-.012.082a5 5 0 01-4.245 4.245L11 14.667V17a1 1 0 11-2 0v-2.333l-.082-.012a5 5 0 01-4.245-4.245L4.333 10H3a1 1 0 110-2h1.333l.027-.86a1 1 0 01.686-.827L9 4.323V3a1 1 0 011-1z" />
                </svg>
              </>
            )}

          </motion.button>


          {/* Theme toggle */}
          <button className="dark-mode-toggle text-3xl" onClick={toggleTheme}>
            {isDarkMode ? "🌙" : "☀️"}
          </button>

          <ThreeLineMenu isEducator={false} isDarkMode={isDarkMode} />
        </div>
      </nav>
      {isDarkMode && <div className="border-b-4 border-gold"></div>}
      {/* Coins Section */}
      <div className="max-w-7xl mx-auto px-6 pt-8 flex justify-end">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className={`px-6 py-3 rounded-2xl text-2xl sm:text-3xl font-black flex items-center gap-2 ${isDarkMode ? "text-gold" : "light-glass-card text-amber-700"
            }`}
        >
          <span>🪙 Coins:</span>
          <span className={isDarkMode ? "text-white" : "text-slate-900"}>{coins}</span>
        </motion.div>
      </div>
      {/* Redeem Section */}
      <div className="max-w-7xl mx-auto p-6 sm:p-8 pb-16">
        <h1 className={`text-4xl font-black text-center mb-10 ${isDarkMode ? 'dark:text-gold' : 'light-gradient-text'
          }`}>
          Redeem Your Coins
        </h1>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {offers.map((offer, index) => (
            <motion.div
              key={index}
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05 }}
              whileHover={{ y: -5 }}
              className={`rounded-2xl p-6 transition-all ${isDarkMode
                ? "border border-gold shadow-lg bg-black text-gold"
                : "light-glass-card text-slate-900"
                }`}
            >
              <h2 className={`text-2xl font-bold mb-2 ${isDarkMode ? 'text-gold' : 'text-slate-900'
                }`}>
                Redeem Offer
              </h2>
              <p className={`mt-2 text-lg font-medium ${isDarkMode ? 'text-gold' : 'text-slate-600'
                }`}>
                Coins Required: <span className={`font-black ${isDarkMode ? "text-white" : "text-amber-700"}`}>{offer.coinsRequired}</span>
              </p>
              <p className={`mt-1 text-lg font-medium ${isDarkMode ? 'text-gold' : 'text-slate-600'
                }`}>
                You'll Get: <span className={`font-black ${isDarkMode ? "text-emerald-400" : "text-emerald-700"}`}>{offer.ethers} Ethers</span>
              </p>
              <button
                disabled={isRedeeming}
                className={`px-6 py-2.5 mt-5 rounded-xl font-bold w-full transition-all ${
                  isDarkMode
                    ? "bg-gold text-black hover:bg-amber-400"
                    : "bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500 text-white shadow-md shadow-amber-500/20 light-btn-shimmer"
                } disabled:opacity-60`}
                onClick={walletConnected ? () => handleWalletClick(offer) : connectWallet}
              >
                {isRedeeming ? "Redeeming..." : "Redeem"}
              </button>
            </motion.div>
          ))}
        </div>
      </div>

      {/* Coin Redemption Receipt Modal */}
      <AnimatePresence>
        {latestReceipt && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              className={`w-full max-w-lg rounded-3xl p-6 sm:p-8 border shadow-2xl relative ${
                isDarkMode
                  ? "bg-gray-900 border-amber-500/40 text-white"
                  : "bg-white border-amber-200 text-slate-900"
              }`}
            >
              <button
                onClick={() => setLatestReceipt(null)}
                className={`absolute top-5 right-5 p-2 rounded-full transition-colors ${
                  isDarkMode ? "hover:bg-gray-800 text-gray-400" : "hover:bg-slate-100 text-slate-500"
                }`}
                aria-label="Close receipt modal"
              >
                <FiX className="w-5 h-5" />
              </button>

              <div className="text-center mb-6">
                <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-500">
                  <FiCheckCircle className="w-8 h-8" />
                </div>
                <h2 className="text-2xl font-black">Coin Redemption Receipt</h2>
                <p className={`text-xs mt-1 ${isDarkMode ? "text-gray-400" : "text-slate-500"}`}>
                  Receipt No: <span className="font-mono font-bold text-amber-500">{latestReceipt.invoice_no}</span>
                </p>
              </div>

              <div className={`rounded-2xl p-4 space-y-3 text-sm mb-6 border ${
                isDarkMode ? "bg-gray-800/70 border-gray-700" : "bg-slate-50 border-slate-200"
              }`}>
                <div className="flex justify-between gap-4">
                  <span className={isDarkMode ? "text-gray-400" : "text-slate-500"}>Student</span>
                  <span className="font-bold">{latestReceipt.student_name}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className={isDarkMode ? "text-gray-400" : "text-slate-500"}>Coins Redeemed</span>
                  <span className="font-bold text-amber-500">-{latestReceipt.coins_redeemed} Coins</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className={isDarkMode ? "text-gray-400" : "text-slate-500"}>Reward Value</span>
                  <span className="font-black text-emerald-500">+{latestReceipt.ethers_reward ?? latestReceipt.amount} ETH</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className={isDarkMode ? "text-gray-400" : "text-slate-500"}>Remaining Coins</span>
                  <span className="font-bold">{latestReceipt.remaining_coins} Coins</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className={isDarkMode ? "text-gray-400" : "text-slate-500"}>Reference ID</span>
                  <span className="font-mono text-xs truncate max-w-[220px]">{latestReceipt.transaction_address}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className={isDarkMode ? "text-gray-400" : "text-slate-500"}>Date & Time</span>
                  <span className="text-xs font-medium">{latestReceipt.date}</span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  onClick={() => downloadCoinRedemptionReceipt(latestReceipt)}
                  className="flex-1 py-3 px-4 rounded-xl font-bold text-sm bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-black shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <FiDownload className="w-4 h-4" />
                  <span>Download Receipt</span>
                </button>
                <Link
                  to="/transaction"
                  className={`flex-1 py-3 px-4 rounded-xl font-bold text-sm text-center border transition-all flex items-center justify-center ${
                    isDarkMode
                      ? "border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                      : "border-amber-300 text-amber-700 hover:bg-amber-50"
                  }`}
                >
                  View Transaction History
                </Link>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default RedeemPage;
