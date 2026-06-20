import { Link } from "react-router-dom";

import { useAuth } from "../../context/AuthContext.jsx";

import "./PlayOnline.css";

function PlayOnline() {
  const { currentUser } = useAuth();

  if (!currentUser) {
    return (
      <main className="play-online-page">
        <section className="play-online-card">
          <h1>ითამაშე ონლაინ</h1>
          <p>ონლაინ სოლო რეჟიმისთვის საჭიროა ავტორიზაცია.</p>
          <div className="play-online-actions">
            <Link to="/login">შესვლა / რეგისტრაცია</Link>
            <Link to="/">მთავარი გვერდი</Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="play-online-page">
      <section className="play-online-card">
        <h1>ითამაშე ონლაინ</h1>
        <p>სოლო ონლაინ რეჟიმი მალე დაემატება.</p>
        <div className="play-online-actions">
          <Link to="/leaderboard">ლიდერბორდი</Link>
          <Link to="/dashboard">Dashboard</Link>
        </div>
      </section>
    </main>
  );
}

export default PlayOnline;
