import { Link } from "react-router-dom";

import "./NotFound.css";

function NotFound() {
  return (
    <main className="not-found-page">
      <section className="not-found-card">
        <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />
        <p className="not-found-kicker">404</p>
        <h1>გვერდი ვერ მოიძებნა</h1>
        <p>მისამართი არასწორია ან გვერდი აღარ არსებობს.</p>

        <Link to="/" className="not-found-home">
          მთავარ გვერდზე დაბრუნება
        </Link>
      </section>
    </main>
  );
}

export default NotFound;
