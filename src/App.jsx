import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";

import ProtectedRoute from "./components/auth/ProtectedRoute.jsx";
import { useAuth } from "./context/AuthContext.jsx";
import Login from "./pages/Auth/Login.jsx";
import Dashboard from "./pages/Dashboard/Dashboard.jsx";
import TeamGame from "./pages/Game/TeamGame.jsx";
import HostGame from "./pages/HostGame/HostGame.jsx";
import JoinRoom from "./pages/JoinRoom/JoinRoom.jsx";
import Landing from "./pages/Landing/Landing.jsx";
import Leaderboard from "./pages/Leaderboard/Leaderboard.jsx";
import NotFound from "./pages/NotFound/NotFound.jsx";
import PlayOnline from "./pages/PlayOnline/PlayOnline.jsx";
import Results from "./pages/Results/Results.jsx";
import CreateRoom from "./pages/rooms/CreateRoom.jsx";
import RoomLobby from "./pages/rooms/RoomLobby.jsx";

function readJsonFromStorage(key) {
  const raw = localStorage.getItem(key);

  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function LegacyGameRedirect() {
  const { currentUser } = useAuth();

  if (currentUser) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Navigate to="/join-room" replace />;
}

function LegacyTeamGameRedirect() {
  const { teamId } = useParams();

  const savedPlayer = readJsonFromStorage("vsr_player");

  const roomCode = String(savedPlayer?.roomCode || "").toUpperCase();

  if (!roomCode) {
    return <Navigate to="/join-room" replace />;
  }

  return <Navigate to={`/team-game/${roomCode}/${teamId}`} replace />;
}

function ProtectedHostOnlyRoute({ children }) {
  return <ProtectedRoute>{children}</ProtectedRoute>;
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route
          path="/dashboard"
          element={
            <ProtectedHostOnlyRoute>
              <Dashboard />
            </ProtectedHostOnlyRoute>
          }
        />
        <Route
          path="/create-room"
          element={
            <ProtectedHostOnlyRoute>
              <CreateRoom />
            </ProtectedHostOnlyRoute>
          }
        />
        <Route path="/join-room" element={<JoinRoom />} />
        <Route path="/room/:roomCode" element={<RoomLobby />} />
        <Route path="/host-game/:roomCode" element={<HostGame />} />
        <Route path="/team-game/:roomCode/:teamId" element={<TeamGame />} />
        <Route path="/results/:roomCode" element={<Results />} />
        <Route path="/play-online" element={<PlayOnline />} />
        <Route path="/leaderboard" element={<Leaderboard />} />

        <Route path="/game" element={<LegacyGameRedirect />} />
        <Route path="/team-game/:teamId" element={<LegacyTeamGameRedirect />} />
        <Route path="/room/:roomCode/game" element={<RoomToHostRedirect />} />

        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}

function RoomToHostRedirect() {
  const { roomCode } = useParams();
  return <Navigate to={`/host-game/${String(roomCode || "").toUpperCase()}`} replace />;
}

export default App;
