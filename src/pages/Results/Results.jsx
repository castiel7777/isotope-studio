import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { ROOM_STATUSES } from "../../config/gameConfig.js";
import { getRoomResults } from "../../firebase/gameService.js";

import "./Results.css";

function Results() {
  const { roomCode } = useParams();
  const currentRoomCode = String(roomCode || "").toUpperCase();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [results, setResults] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function loadResults() {
      if (!currentRoomCode) {
        setResults(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setLoadError("");

      try {
        const nextResults = await getRoomResults(currentRoomCode);

        if (cancelled) {
          return;
        }

        setResults(nextResults);
        setLoading(false);
      } catch (error) {
        if (cancelled) {
          return;
        }

        console.error("RESULTS LOAD ERROR:", error);
        setLoadError("შედეგების ჩატვირთვა ვერ მოხერხდა.");
        setResults(null);
        setLoading(false);
      }
    }

    loadResults();

    return () => {
      cancelled = true;
    };
  }, [currentRoomCode]);

  const scoreboard = useMemo(() => {
    if (!Array.isArray(results?.scoreboard)) {
      return [];
    }

    return [...results.scoreboard]
      .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
      .map((team, index) => ({
        ...team,
        rank: index + 1
      }));
  }, [results]);
  const winner = scoreboard[0] || null;

  if (loading) {
    return (
      <main className="results-page">
        <section className="results-card">
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
          <p className="results-kicker">შედეგები</p>
          <h1>იტვირთება...</h1>
          <p>გთხოვ მოიცადე.</p>
        </section>
      </main>
    );
  }

  if (!currentRoomCode || !results) {
    return (
      <main className="results-page">
        <section className="results-card">
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
          <p className="results-kicker">შედეგები</p>
          <h1>ოთახი ვერ მოიძებნა</h1>
          <p>{loadError || "გადაამოწმე ოთახის კოდი და სცადე თავიდან."}</p>
          <div className="results-actions">
            <Link to="/join-room">ოთახში შესვლა</Link>
            <Link to="/">მთავარი გვერდი</Link>
          </div>
        </section>
      </main>
    );
  }

  if (results.status !== ROOM_STATUSES.FINISHED) {
    return (
      <main className="results-page">
        <section className="results-card">
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
          <p className="results-kicker">შედეგები</p>
          <h1>შედეგები ჯერ მზად არ არის</h1>
          <p>დაელოდეთ თამაშის დასრულებას.</p>
          <div className="results-actions">
            <Link to={`/room/${currentRoomCode}`}>ოთახში დაბრუნება</Link>
            <Link to="/">მთავარი გვერდი</Link>
          </div>
        </section>
      </main>
    );
  }

  if (scoreboard.length === 0) {
    return (
      <main className="results-page">
        <section className="results-card">
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
          <p className="results-kicker">შედეგები</p>
          <h1>შედეგები ვერ მოიძებნა</h1>
          <p>{loadError || "ამ ოთახისთვის საბოლოო შედეგი არ არის შენახული."}</p>
          <div className="results-actions">
            <Link to="/join-room">ოთახში შესვლა</Link>
            <Link to="/">მთავარი გვერდი</Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="results-page">
      <section className="results-shell">
        <header className="results-header">
          <p className="results-kicker">საბოლოო შედეგები</p>
          <h1>ოთახი {currentRoomCode}</h1>
        </header>

        {winner ? (
          <section className="winner-strip">
            <span>გამარჯვებული</span>
            <strong>{winner.teamName || `გუნდი ${winner.teamId}`}</strong>
            <em>{Number(winner.score || 0).toLocaleString()} ქულა</em>
          </section>
        ) : null}

        <div className="results-list">
          {scoreboard.map((team) => (
            <article className="results-row" key={team.teamId || `${team.teamName}-${team.rank}`}>
              <span className="rank">#{team.rank}</span>
              <div>
                <h2>{team.teamName || `გუნდი ${team.teamId}`}</h2>
                <p>
                  ტექსტური კითხვები: {team.textCompletedCount || 0}/{team.totalTextQuestions || 0}
                </p>
                <div className="results-players">
                  {(team.players || []).map((player) => (
                    <div className="results-player" key={`${team.teamId}-${player.playerId || player.id}`}>
                      <img src={player.avatarUrl || "/assets/brand/vsr.png"} alt={player.name || "player"} />
                      <span>{player.name || "მოთამაშე"}</span>
                      {player.isCaptain ? <small>კაპიტანი</small> : null}
                    </div>
                  ))}
                </div>
              </div>
              <strong>{Number(team.score || 0).toLocaleString()} ქულა</strong>
            </article>
          ))}
        </div>

        <div className="results-actions">
          <Link to="/join-room">ოთახში შესვლა</Link>
          <Link to="/">მთავარი გვერდი</Link>
        </div>
      </section>
    </main>
  );
}

export default Results;
