const statusNode = document.getElementById("planStatus");

if (statusNode) {
  statusNode.textContent = "正在加载 3D 场景模块...";
}

void import("./runtime.js")
  .then(() => {
    if (statusNode) {
      statusNode.textContent = "3D 场景已加载";
    }
  })
  .catch((error) => {
    if (statusNode) {
      statusNode.textContent = "3D 模块加载失败，请查看控制台日志";
    }
    console.error("Failed to load runtime module", error);
  });
