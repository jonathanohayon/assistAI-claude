// The number line of a connector's delete dialog (C1b), pure and client-safe,
// so every site's dialog (today's ConnectorsList, the vox customer space)
// reads the SAME rule. Until BE step B5, deleting a connector frees the
// number FROM THE CONNECTOR but the number stays on the account: "kept".
// Only the server may say otherwise, with `numberKept: false` (B5); nothing
// here ever guesses "released".
export function deleteNumberLine(numberKept: boolean | undefined): "kept" | "released" {
  return numberKept === false ? "released" : "kept";
}
