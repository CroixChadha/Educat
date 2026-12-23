"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const port = Number(process.env.HARNESS_PORT) || 8420;
const backendUrl = `http://127.0.0.1:${port}`;

contextBridge.exposeInMainWorld("learningDesktop", {
  isElectron: true,
  backendUrl,

  showNotification: (payload) => ipcRenderer.invoke("show-notification", payload),

  onNavigateToTopic: (callback) => {
    if (typeof callback !== "function") {
      return () => {};
    }
    const handler = (_event, topicId) => {
      if (typeof topicId === "string" && topicId.length > 0) {
        callback(topicId);
      }
    };
    ipcRenderer.on("navigate-to-topic", handler);
    return () => {
      ipcRenderer.removeListener("navigate-to-topic", handler);
    };
  },

  onNavigateToView: (callback) => {
    if (typeof callback !== "function") {
      return () => {};
    }
    const handler = (_event, view) => {
      if (typeof view === "string" && view.length > 0) {
        callback(view);
      }
    };
    ipcRenderer.on("navigate-to-view", handler);
    return () => {
      ipcRenderer.removeListener("navigate-to-view", handler);
    };
  },

  openPath: (targetPath) => ipcRenderer.invoke("open-path", targetPath),

  getAppInfo: () => ipcRenderer.invoke("get-app-info"),

  requestMicrophonePermission: () => ipcRenderer.invoke("request-mic-permission"),
});
