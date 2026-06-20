import { Link, useNavigate } from "react-router-dom";

import { logoutUser } from "../../firebase/authService.js";
import { useAuth } from "../../context/AuthContext.jsx";

import "./Dashboard.css";

function Dashboard() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const lastRoomCode = String(localStorage.getItem("vsr_last_room_code") || "")
    .trim()
    .toUpperCase();

  async function handleLogout() {
    try {
      await logoutUser();
      navigate("/login");
    } catch (error) {
      console.error("Logout failed:", error);
    }
  }

  return (
    <main className="dashboard-page">
      <section className="dashboard-shell">
        <header className="dashboard-header">
          <div>
            <p className="dashboard-eyebrow">ჰოსტის პანელი</p>
            <h1>ოთახების მართვა</h1>
            <p className="dashboard-subtitle">შექმენი ოთახი და გაუშვი გუნდური თამაში.</p>
          </div>

          <div className="dashboard-user">
            {currentUser?.photoURL ? (
              <img src={currentUser.photoURL} alt={currentUser.displayName || "Host"} />
            ) : (
              <strong>{(currentUser?.displayName || currentUser?.email || "H").slice(0, 1).toUpperCase()}</strong>
            )}
            <span>{currentUser?.email || "Host"}</span>
            <button
              type="button"
              className="dashboard-logout-btn"
              onClick={handleLogout}
            >
              გამოსვლა
            </button>
          </div>
        </header>

        <div className="dashboard-actions">
          <Link to="/create-room" className="dash-card primary">
            <h2>ახალი ოთახის შექმნა</h2>
            <p>რეჟიმი, დრო, გუნდები და კითხვები ერთ ნაკადში.</p>
          </Link>

          {lastRoomCode ? (
            <Link to={`/room/${lastRoomCode}`} className="dash-card">
              <h2>ბოლო ოთახი</h2>
              <p>გაგრძელება: {lastRoomCode}</p>
            </Link>
          ) : null}

          <Link to="/play-online" className="dash-card future">
            <h2>Online solo</h2>
            <p>მოთამაშის ავტორიზაციით, ლიდერბორდით და თვიური გათამაშებით.</p>
          </Link>

          <Link to="/leaderboard" className="dash-card future">
            <h2>ლიდერბორდი</h2>
            <p>მომავალი ონლაინ რეჟიმის ქულების დაფა.</p>
          </Link>
        </div>

        <Link to="/" className="dashboard-home-link">
          მთავარ გვერდზე დაბრუნება
        </Link>
      </section>
    </main>
  );
}

export default Dashboard;
