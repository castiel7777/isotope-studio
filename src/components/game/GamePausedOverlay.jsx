import "./GameStatusOverlays.css";

function GamePausedOverlay({
  title = "თამაში დაპაუზებულია",
  description = "დაელოდეთ წამყვანს"
}) {
  return (
    <div className="game-status-overlay" role="status" aria-live="polite">
      <div className="game-status-card paused">
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
    </div>
  );
}

export default GamePausedOverlay;
