// Reusable player identity helpers.
// These are intentionally lightweight and compatible with local session storage.

const DEFAULT_AVATAR_FALLBACK = "/assets/brand/vsr.png";

export const DEFAULT_PLAYER_AVATARS = Object.freeze([
  DEFAULT_AVATAR_FALLBACK,
  "https://api.dicebear.com/9.x/fun-emoji/svg?seed=Captain",
  "https://api.dicebear.com/9.x/fun-emoji/svg?seed=Strategist",
  "https://api.dicebear.com/9.x/fun-emoji/svg?seed=Blitz",
  "https://api.dicebear.com/9.x/fun-emoji/svg?seed=QuizMaster"
]);

function sanitizeAvatarUrl(avatarUrl) {
  const clean = String(avatarUrl || "").trim();

  if (!clean) {
    return DEFAULT_PLAYER_AVATARS[0];
  }

  return clean;
}

export function createPlayerShape({
  playerId,
  name,
  avatarUrl,
  isCaptain = false,
  joinedAt
}) {
  return {
    playerId: String(playerId || ""),
    name: String(name || "").trim(),
    avatarUrl: sanitizeAvatarUrl(avatarUrl),
    isCaptain: Boolean(isCaptain),
    joinedAt: joinedAt || new Date().toISOString()
  };
}

export function getTeamCaptain(team) {
  const players = Array.isArray(team?.players) ? team.players : [];
  return players.find((player) => Boolean(player?.isCaptain)) || null;
}

export function assignCaptainIfMissing(team) {
  const players = Array.isArray(team?.players) ? [...team.players] : [];

  if (players.length === 0) {
    return {
      ...(team || {}),
      players
    };
  }

  if (players.some((player) => Boolean(player?.isCaptain))) {
    return {
      ...(team || {}),
      players
    };
  }

  const updatedPlayers = players.map((player, index) => {
    return {
      ...player,
      isCaptain: index === 0
    };
  });

  return {
    ...(team || {}),
    players: updatedPlayers
  };
}

export function getAvatarForPlayerSeed(seed = "player") {
  const cleanSeed = String(seed || "player").trim() || "player";
  return `https://api.dicebear.com/9.x/fun-emoji/svg?seed=${encodeURIComponent(cleanSeed)}`;
}
