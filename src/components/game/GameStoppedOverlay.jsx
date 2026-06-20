import { Link } from "react-router-dom";

import "./GameStatusOverlays.css";

function GameStoppedOverlay({
  title = "თამაში შეჩერებულია წამყვანის მიერ",
  backLabel = "მთავარ გვერდზე დაბრუნება",
  backTo = "/"
}) {
  return (
    <div className="game-status-overlay" role="status" aria-live="polite">
      <div className="game-status-card stopped">
        <h2>{title}</h2>
        <Link to={backTo}>{backLabel}</Link>
      </div>
    </div>
  );
}

export default GameStoppedOverlay;
