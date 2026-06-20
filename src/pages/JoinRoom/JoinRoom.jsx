import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { getRoomByCode } from "../../firebase/roomService.js";

import "./JoinRoom.css";

function JoinRoom() {
  const navigate = useNavigate();

  const [roomCode, setRoomCode] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  async function handleJoinRoom(event) {
    event.preventDefault();

    const cleanCode = roomCode.trim().toUpperCase();

    if (!cleanCode) {
      setError("ოთახის კოდი ჩაწერე.");
      return;
    }

    setChecking(true);
    setError("");

    try {
      const room = await getRoomByCode(cleanCode);

      if (!room) {
        setError("ასეთი ოთახი ვერ მოიძებნა.");
        return;
      }

      if (room.status === "finished") {
        setError("ეს თამაში უკვე დასრულებულია.");
        return;
      }

      localStorage.setItem("vsr_last_room_code", cleanCode);

      navigate(`/room/${cleanCode}`);
    } catch (error) {
      console.error("JOIN ROOM ERROR:", error);
      setError("ოთახში შესვლა ვერ მოხერხდა.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <main className="join-room-page">
      <section className="join-room-card">
        <img src="/assets/brand/vsr.png" alt="ვინ? სად? როგორ?" />

        <p className="join-room-kicker">თამაშში შესვლა</p>

        <h1>შეიყვანე ოთახის კოდი</h1>

        <p className="join-room-text">
          წამყვანმა უნდა მოგცეს ოთახის კოდი. კოდის შეყვანის შემდეგ შეძლებ
          გუნდში შესვლას.
        </p>

        <form onSubmit={handleJoinRoom} className="join-room-form">
          <input
            value={roomCode}
            onChange={(event) => setRoomCode(event.target.value.toUpperCase())}
            placeholder="მაგ: IXQ2V2"
            maxLength={8}
          />

          <button type="submit" disabled={checking}>
            {checking ? "მოწმდება..." : "ოთახში შესვლა"}
          </button>
        </form>

        {error && <div className="join-room-error">{error}</div>}

        <div className="join-room-links">
          <Link to="/">← მთავარზე დაბრუნება</Link>
          <Link to="/dashboard">Host Dashboard</Link>
        </div>
      </section>
    </main>
  );
}

export default JoinRoom;