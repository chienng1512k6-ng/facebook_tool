const DEFAULT_FOLDERS = [
  { id: "birds", name: "Bird photography", short: "Birds", color: "#3a9be8" },
  {
    id: "wildlife",
    name: "Italian wildlife",
    short: "Wildlife",
    color: "#4fae84",
  },
  { id: "landscape", name: "Landscapes", short: "Landscape", color: "#d7a24c" },
  { id: "macro", name: "Macro & detail", short: "Macro", color: "#9a7ee0" },
];
const DEFAULT_TEMPLATES = [
  {
    name: "Bird ID + gear",
    body: "{species}.\n\nCanon 1 DX II\nCanon EF 600mm f/4,0 L IS II USM",
  },
  {
    name: "Location + date",
    body: "{species} — {location}, {month}.\n\nShot handheld at first light.",
  },
  { name: "Minimal", body: "{species}." },
];
const DUOS = [
  ["#1d4e6b", "#3b8fb8"],
  ["#3a2f5c", "#7d5fc4"],
  ["#5c3a2a", "#c08a52"],
  ["#234b3a", "#4fae84"],
  ["#4a2f3a", "#c46f93"],
  ["#2a3b5c", "#5f86c4"],
];

module.exports = { DEFAULT_FOLDERS, DEFAULT_TEMPLATES, DUOS };
