// Name the contract PDF is saved as, without extension: "CONTRATO 2443 JUAN PÉREZ".
// Empty parts are skipped; characters not allowed in file names are dropped.
export function buildContractPdfName(
  contractNumber: string | null | undefined,
  clientName: string | null | undefined
) {
  const clean = (value: string | null | undefined) =>
    (value ?? "")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80)
      .trim();
  const number = clean(contractNumber).replace(/^#+/, "").trim();
  return ["CONTRATO", number, clean(clientName)].filter(Boolean).join(" ").toUpperCase();
}
