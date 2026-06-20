import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import {
  DEFAULT_ENABLED_ROUNDS,
  GAME_PHASES,
  ROUND_DEFINITIONS
} from "../../config/gameConfig.js";
import { useAuth } from "../../context/AuthContext.jsx";
import { createRoomInFirestore } from "../../firebase/roomService.js";

import "./CreateRoom.css";

const CATEGORY_OPTIONS = [
  { value: "all", label: "ყველა კატეგორია" },
  { value: "ზოგადი", label: "ზოგადი" },
  { value: "ისტორია", label: "ისტორია" },
  { value: "გეოგრაფია", label: "გეოგრაფია" },
  { value: "კინო", label: "კინო" },
  { value: "სპორტი", label: "სპორტი" }
];

const ROUND_ORDER = [
  GAME_PHASES.TEXT,
  GAME_PHASES.PHOTO,
  GAME_PHASES.TRUE_FALSE,
  GAME_PHASES.MULTIPLE_CHOICE,
  GAME_PHASES.BLITZ,
  GAME_PHASES.RISK,
  GAME_PHASES.HINTS
];

function CreateRoom() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();

  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const [settings, setSettings] = useState({
    roomName: "სატესტო ოთახი",
    gameMode: "classic",
    questionTime: 60,
    category: "all",
    easyQuestionCount: 3,
    mediumQuestionCount: 3,
    hardQuestionCount: 3,
    teamCount: 2,
    playersPerTeam: 2,
    autoScoring: true,
    allowSpectators: true,
    roundSelection: { ...DEFAULT_ENABLED_ROUNDS },
    enabledRounds: { ...DEFAULT_ENABLED_ROUNDS }
  });

  const totalTextQuestions = useMemo(() => {
    return (
      Number(settings.easyQuestionCount || 0) +
      Number(settings.mediumQuestionCount || 0) +
      Number(settings.hardQuestionCount || 0)
    );
  }, [settings.easyQuestionCount, settings.mediumQuestionCount, settings.hardQuestionCount]);

  function updateSetting(key, value) {
    setSettings((prev) => ({
      ...prev,
      [key]: value
    }));
  }

  function updateRoundSelection(roundId, enabled) {
    setSettings((prev) => {
      const nextRoundSelection = {
        ...prev.roundSelection,
        [roundId]: enabled
      };

      return {
        ...prev,
        roundSelection: nextRoundSelection,
        enabledRounds: nextRoundSelection
      };
    });
  }

  async function createRoom(event) {
    event.preventDefault();

    if (!currentUser) {
      setCreateError("ოთახის შესაქმნელად ჯერ Google-ით უნდა შეხვიდე.");
      return;
    }

    setIsCreating(true);
    setCreateError("");

    try {
      const roomData = await createRoomInFirestore({
        settings: {
          ...settings,
          questionCount: totalTextQuestions
        },
        host: currentUser
      });

      localStorage.setItem("vsr_last_room_code", String(roomData.roomCode || "").toUpperCase());
      navigate(`/room/${roomData.roomCode}`);
    } catch (error) {
      console.error("CREATE ROOM ERROR:", error);
      setCreateError("ოთახის შექმნა ვერ მოხერხდა. სცადე თავიდან.");
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <main className="create-room-page">
      <section className="create-room-shell">
        <header className="create-room-header">
          <div>
            <p>ახალი ოთახი</p>
            <h1>თამაშის პარამეტრები</h1>
            <span>კომპაქტური კონფიგურაცია ჰოსტისთვის.</span>
          </div>
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
        </header>

        <form className="room-form" onSubmit={createRoom}>
          <article className="form-card">
            <h2>ძირითადი</h2>
            <label htmlFor="room-name">ოთახის სახელი</label>
            <input
              id="room-name"
              value={settings.roomName}
              onChange={(event) => updateSetting("roomName", event.target.value)}
              placeholder="მაგ: პარასკევის თამაში"
            />

            <label htmlFor="category-select">კატეგორია</label>
            <select
              id="category-select"
              value={settings.category}
              onChange={(event) => updateSetting("category", event.target.value)}
            >
              {CATEGORY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <label htmlFor="game-mode">რეჟიმი</label>
            <select
              id="game-mode"
              value={settings.gameMode}
              onChange={(event) => updateSetting("gameMode", event.target.value)}
            >
              <option value="classic">Classic</option>
              <option value="speed">Speed</option>
              <option value="training">Training</option>
            </select>

            <label htmlFor="question-time">კითხვის დრო</label>
            <select
              id="question-time"
              value={settings.questionTime}
              onChange={(event) => updateSetting("questionTime", Number(event.target.value))}
            >
              <option value={30}>30 წმ</option>
              <option value={45}>45 წმ</option>
              <option value={60}>60 წმ</option>
              <option value={90}>90 წმ</option>
              <option value={120}>120 წმ</option>
            </select>
          </article>

          <article className="form-card">
            <h2>გუნდები</h2>
            <label htmlFor="team-count">გუნდების რაოდენობა</label>
            <select
              id="team-count"
              value={settings.teamCount}
              onChange={(event) => updateSetting("teamCount", Number(event.target.value))}
            >
              <option value={2}>2 გუნდი</option>
              <option value={3}>3 გუნდი</option>
              <option value={4}>4 გუნდი</option>
            </select>

            <label htmlFor="players-per-team">მოთამაშეები გუნდში</label>
            <select
              id="players-per-team"
              value={settings.playersPerTeam}
              onChange={(event) => updateSetting("playersPerTeam", Number(event.target.value))}
            >
              <option value={1}>1 მოთამაშე</option>
              <option value={2}>2 მოთამაშე</option>
              <option value={3}>3 მოთამაშე</option>
              <option value={4}>4 მოთამაშე</option>
              <option value={5}>5 მოთამაშე</option>
              <option value={6}>6 მოთამაშე</option>
            </select>

            <div className="compact-toggles">
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={settings.autoScoring}
                  onChange={() => updateSetting("autoScoring", !settings.autoScoring)}
                />
                სწრაფი ქულები
              </label>

              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={settings.allowSpectators}
                  onChange={() => updateSetting("allowSpectators", !settings.allowSpectators)}
                />
                მაყურებლების დაშვება
              </label>
            </div>
          </article>

          <details className="form-card form-details" open>
            <summary>
              <span>კითხვები</span>
              <strong>{totalTextQuestions}</strong>
            </summary>
            <label htmlFor="easy-count">მარტივი</label>
            <select
              id="easy-count"
              value={settings.easyQuestionCount}
              onChange={(event) => updateSetting("easyQuestionCount", Number(event.target.value))}
            >
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
              <option value={5}>5</option>
            </select>

            <label htmlFor="medium-count">საშუალო</label>
            <select
              id="medium-count"
              value={settings.mediumQuestionCount}
              onChange={(event) => updateSetting("mediumQuestionCount", Number(event.target.value))}
            >
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
              <option value={5}>5</option>
            </select>

            <label htmlFor="hard-count">რთული</label>
            <select
              id="hard-count"
              value={settings.hardQuestionCount}
              onChange={(event) => updateSetting("hardQuestionCount", Number(event.target.value))}
            >
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
              <option value={5}>5</option>
            </select>

            <div className="create-summary-row">
              <span>სულ ტექსტური კითხვა</span>
              <strong>{totalTextQuestions}</strong>
            </div>
          </details>

          <details className="form-card form-details">
            <summary>
              <span>რაუნდები და მომავალი რეჟიმები</span>
              <strong>Advanced</strong>
            </summary>
            <div className="round-list">
              {ROUND_ORDER.map((roundId) => {
                const definition = ROUND_DEFINITIONS[roundId];
                const isCoreRound = roundId === GAME_PHASES.TEXT || roundId === GAME_PHASES.PHOTO;
                const isComingSoon = !isCoreRound;
                const enabled = Boolean(settings.roundSelection?.[roundId]);

                return (
                  <label key={roundId} className={`round-item ${enabled ? "enabled" : ""}`}>
                    <div>
                      <strong>{definition?.label || roundId}</strong>
                      {isComingSoon ? <span>მალე</span> : <span>აქტიური</span>}
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={isComingSoon}
                      onChange={(event) => updateRoundSelection(roundId, event.target.checked)}
                    />
                  </label>
                );
              })}
            </div>
          </details>

          <div className="create-actions">
            <Link to="/dashboard">← უკან</Link>
            <button type="submit" disabled={isCreating}>
              {isCreating ? "იქმნება..." : "ოთახის შექმნა"}
            </button>
          </div>

          {createError ? <p className="create-room-error">{createError}</p> : null}
        </form>
      </section>
    </main>
  );
}

export default CreateRoom;
