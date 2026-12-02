const analysisStatus = document.getElementById("analysisStatus");

document.getElementById("analyzeBtn").addEventListener("click", async () => {
  await materialsReady;
  analysisStatus.textContent = getMaterialBlocks().length ? "素材を読み込みました。" : EMPTY_MATERIALS;
});
