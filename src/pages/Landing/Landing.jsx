import { Link, useNavigate } from "react-router-dom";

import Header from "../../components/layout/Header.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import { logoutUser } from "../../firebase/authService.js";

import "./Landing.css";

function Landing() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();

  async function handleLogout() {
    try {
      await logoutUser();
    } catch (error) {
      console.error("Landing logout failed:", error);
    }
  }

  return (
    <main className="landing-page">
      <Header />
      <section className="landing-auth-corner" aria-label="landing-auth">
        {currentUser ? (
          <div className="landing-auth-user">
            <div className="landing-auth-user-meta">
              {currentUser.photoURL ? (
                <img src={currentUser.photoURL} alt={currentUser.displayName || "user"} />
              ) : (
                <span className="landing-auth-user-fallback">
                  {(currentUser.displayName || "H").slice(0, 1).toUpperCase()}
                </span>
              )}
              <strong>{currentUser.displayName || currentUser.email || "Host"}</strong>
            </div>
            <div className="landing-auth-corner-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => navigate("/dashboard")}
              >
                Dashboard
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={handleLogout}
              >
                გამოსვლა
              </button>
            </div>
          </div>
        ) : (
          <Link to="/login" className="secondary-btn landing-auth-link">
            შესვლა / რეგისტრაცია
          </Link>
        )}
      </section>

      <section className="hero" id="start">
        <div className="hero-glow"></div>

        <div className="hero-content">
          <div className="logo-showcase">
            <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ? ლოგო" />
          </div>

          <p className="eyebrow">ონლაინ ინტელექტუალური თამაში</p>

          <h1>
            ვინ? სად? როგორ?
            <span>იფიქრე. იმსჯელე. უპასუხე.</span>
          </h1>

          <p className="hero-description">
            შექმენი ოთახი, შეკრიბე გუნდი და უპასუხე კითხვებს დროში.
          </p>

          <div className="hero-actions">
            <Link to="/join-room" className="primary-btn">
              თამაშში შესვლა
            </Link>

            <Link to="/dashboard" className="secondary-btn">
              ოთახის შექმნა
            </Link>
          </div>

          <div className="stats-row">
            <div>
              <strong>60წმ</strong>
              <span>ფიქრის დრო</span>
            </div>

            <div>
              <strong>Live</strong>
              <span>ონლაინ ოთახები</span>
            </div>

            <div>
              <strong>Team</strong>
              <span>გუნდური თამაში</span>
            </div>
          </div>

          <div className="future-mode-strip" id="modes">
            <Link to="/play-online">Online solo მალე</Link>
            <Link to="/leaderboard">ლიდერბორდი მალე</Link>
          </div>
        </div>
      </section>

      <section className="info-section" id="about">
        <div className="section-title">
          <p>როგორ მუშაობს?</p>
          <h2>მარტივი, სწრაფი და აზრიანი თამაში</h2>
        </div>

        <div className="feature-grid">
          <div className="feature-card">
            <span>01</span>
            <h3>შექმენი ოთახი</h3>
            <p>აირჩიე რეჟიმი, დრო და გუნდის პარამეტრები.</p>
          </div>

          <div className="feature-card">
            <span>02</span>
            <h3>შეკრიბე გუნდი</h3>
            <p>გუნდები ერთვებიან ოთახის კოდით, ავტორიზაციის გარეშე.</p>
          </div>

          <div className="feature-card">
            <span>03</span>
            <h3>უპასუხე დროში</h3>
            <p>ჰოსტი აკონტროლებს თამაშს, ქულები ცოცხლად ახლდება.</p>
          </div>
        </div>
      </section>
    </main>
  );
}

export default Landing;
