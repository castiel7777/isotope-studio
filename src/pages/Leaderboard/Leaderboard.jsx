import { Link } from "react-router-dom";

import "./Leaderboard.css";

function Leaderboard() {
  return (
    <main className="leaderboard-page">
      <section className="leaderboard-card">
        <h1>ლიდერბორდი</h1>
        <p>მალე დაემატება.</p>
        <div className="leaderboard-actions">
          <Link to="/play-online">ითამაშე ონლაინ</Link>
          <Link to="/">მთავარი გვერდი</Link>
        </div>
      </section>
    </main>
  );
}

export default Leaderboard;
