import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { loginWithGoogle } from "../../firebase/authService.js";
import { useAuth } from "../../context/AuthContext.jsx";

import "./Auth.css";

function Login() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleGoogleLogin() {
    setLoading(true);
    setError("");

    try {
      await loginWithGoogle();
      navigate("/dashboard");
       } catch (error) {
      console.error("GOOGLE LOGIN ERROR:", error);

      const code = error.code || "unknown-error";
      const message = error.message || "No message";

      setError(`${code} — ${message}`);
    } finally {
      setLoading(false);
    }
  }

  if (currentUser) {
    return (
      <main className="auth-page">
        <section className="auth-card">
          <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />

          <p className="auth-label">უკვე შესული ხარ</p>
          <h1>გაგრძელება Dashboard-ში</h1>

          <Link className="auth-link-button" to="/dashboard">
            Dashboard
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />

        <p className="auth-label">Host Login</p>

        <h1>შედი და შექმენი თამაში</h1>

        <p className="auth-text">
          Google ანგარიშით შესვლის შემდეგ შეძლებ ოთახის შექმნას, გუნდების
          მართვას და თამაშის გაშვებას.
        </p>

        <button
          className="google-login-btn"
          onClick={handleGoogleLogin}
          disabled={loading}
        >
          <span>G</span>
          {loading ? "იტვირთება..." : "Google-ით შესვლა"}
        </button>

        {error && <p className="auth-error">{error}</p>}

        <Link className="auth-back" to="/">
          ← მთავარზე დაბრუნება
        </Link>
      </section>
    </main>
  );
}

export default Login;