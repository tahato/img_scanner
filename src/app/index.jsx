import Constants from "expo-constants";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import { Image } from "expo-image";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Linking,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

export default function HomeScreen() {
  const [photo, setPhoto] = useState(null);
  const [pdfUri, setPdfUri] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const [scannedPdfs, setScannedPdfs] = useState([]);
  const [renameTarget, setRenameTarget] = useState(null); // { uri, name }
  const [renameName, setRenameName] = useState("");

  const loadScannedPdfs = async () => {
    try {
      if (!FileSystem.documentDirectory) {
        setScannedPdfs([]);
        return;
      }

      const scansDir = `${FileSystem.documentDirectory}scans`;
      const scansDirInfo = await FileSystem.getInfoAsync(scansDir);

      if (!scansDirInfo.exists) {
        setScannedPdfs([]);
        return;
      }

      const files = await FileSystem.readDirectoryAsync(scansDir);
      const pdfFiles = files
        .filter((name) => name.toLowerCase().endsWith(".pdf"))
        .sort()
        .reverse()
        .map((name) => `${scansDir}/${name}`);

      setScannedPdfs(pdfFiles);
    } catch (error) {
      console.error("Failed to load scanned PDFs:", error);
      setScannedPdfs([]);
    }
  };

  useEffect(() => {
    loadScannedPdfs();
  }, []);

  const buildPdfFromImages = async (images) => {
    const pages = await Promise.all(
      images.map(async (uri) => {
        const base64 = await FileSystem.readAsStringAsync(uri, {
          encoding: FileSystem.EncodingType.Base64,
        });

        return `
        <section class="page">
          <img src="data:image/jpeg;base64,${base64}" />
        </section>
      `;
      }),
    );

    const html = `
    <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <style>
          * { box-sizing: border-box; }
          body { margin: 0; font-family: Arial, sans-serif; background: #ffffff; }
          .page {
            width: 100%;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            page-break-after: always;
            padding: 20px;
            background: #ffffff;
          }
          .page:last-child { page-break-after: auto; }
          img {
            max-width: 100%;
            max-height: 96vh;
            object-fit: contain;
          }
        </style>
      </head>
      <body>${pages.join("")}</body>
    </html>
  `;

    const { uri } = await Print.printToFileAsync({ html });

    const scansDir = `${FileSystem.documentDirectory}scans`;
    const scansDirInfo = await FileSystem.getInfoAsync(scansDir);

    if (!scansDirInfo.exists) {
      await FileSystem.makeDirectoryAsync(scansDir, { intermediates: true });
    }

    const outputUri = `${scansDir}/scan-${Date.now()}.pdf`;
    await FileSystem.copyAsync({ from: uri, to: outputUri });

    return outputUri;
  };

  const scanDocument = async () => {
    if (Platform.OS === "web") {
      Alert.alert("Unsupported", "Document scanner works on Android/iOS only.");
      return;
    }

    if (Constants.appOwnership === "expo") {
      Alert.alert(
        "Native build required",
        "Document scanning does not run in Expo Go. Build and run a development client with: npx expo prebuild then npx expo run:android (or run:ios).",
      );
      return;
    }

    let scannerModule;
    try {
      scannerModule = require("react-native-document-scanner-plugin");
    } catch {
      Alert.alert(
        "Scanner unavailable",
        "Native scanner module is not in this build. Reinstall the app after running: npx expo prebuild and npx expo run:android (or run:ios).",
      );
      return;
    }

    const DocumentScanner = scannerModule.default;
    const ScanDocumentResponseStatus = scannerModule.ScanDocumentResponseStatus;

    setIsBusy(true);
    try {
      const result = await DocumentScanner.scanDocument({
        croppedImageQuality: 100,
        responseType: "imageFilePath",
      });

      if (
        result?.status === ScanDocumentResponseStatus.Cancel ||
        !result?.scannedImages ||
        result.scannedImages.length === 0
      ) {
        return;
      }

      const firstImage = result.scannedImages[0];
      setPhoto(firstImage);

      const generatedPdfUri = await buildPdfFromImages(result.scannedImages);
      setPdfUri(generatedPdfUri);
      await loadScannedPdfs();
      Alert.alert("Saved", `PDF saved locally:\n${generatedPdfUri}`);
    } catch (error) {
      console.error("Scan failed:", error);
      Alert.alert("Scan failed", "Please try scanning again.");
    } finally {
      setIsBusy(false);
    }
  };

  const sharePdf = async () => {
    if (!pdfUri) {
      return;
    }

    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) {
      Alert.alert(
        "Sharing unavailable",
        "Sharing is not available on this device.",
      );
      return;
    }

    await Sharing.shareAsync(pdfUri);
  };

  const renamePdf = async () => {
    if (!renameTarget) return;
    const trimmed = renameName.trim();
    if (!trimmed) {
      Alert.alert("Invalid name", "File name cannot be empty.");
      return;
    }
    const dir = renameTarget.uri.substring(
      0,
      renameTarget.uri.lastIndexOf("/") + 1,
    );
    const newName = trimmed.endsWith(".pdf") ? trimmed : `${trimmed}.pdf`;
    const newUri = `${dir}${newName}`;
    try {
      await FileSystem.moveAsync({ from: renameTarget.uri, to: newUri });
      setScannedPdfs((prev) =>
        prev.map((u) => (u === renameTarget.uri ? newUri : u)),
      );
      if (pdfUri === renameTarget.uri) setPdfUri(newUri);
      setRenameTarget(null);
    } catch (error) {
      console.error("Rename failed:", error);
      Alert.alert("Rename failed", "Could not rename this file.");
    }
  };

  const deletePdf = async (uri) => {
    try {
      await FileSystem.deleteAsync(uri, { idempotent: true });
      setScannedPdfs((prev) => prev.filter((u) => u !== uri));
      if (pdfUri === uri) setPdfUri(null);
    } catch (error) {
      console.error("Delete failed:", error);
      Alert.alert("Delete failed", "Could not delete this file.");
    }
  };


const openPdf = async (uri) => {
  try {
    if (Platform.OS === "android") {
      const contentUri = await FileSystem.getContentUriAsync(uri);

      await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
        data: contentUri,
        flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
        type: "application/pdf",
      });

      return;
    }

    await Linking.openURL(uri);
  } catch (error) {
    console.error("Open PDF failed:", error);
    Alert.alert(
      "Open failed",
      "Could not open this PDF. You can still use Share PDF.",
    );
  }
};

  return (
    <SafeAreaView
      className="flex-1 bg-[#0b1220] p-4 gap-3 mb-10"
      edge={["top", "bottom"]}
    >
      {/* Rename modal */}
      <Modal
        visible={renameTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameTarget(null)}
      >
        <Pressable
          className="flex-1 bg-[#00000099] items-center justify-center"
          onPress={() => setRenameTarget(null)}
        >
          <Pressable
            className="w-4/5 rounded-2xl bg-[#111a2e] border border-[#1f2a44] p-5"
            onPress={() => {}}
          >
            <Text className="text-[#dbe5ff] text-base font-semibold mb-3">
              Rename PDF
            </Text>
            <TextInput
              className="rounded-lg border border-[#2b3b63] bg-[#0f1729] px-3 py-2 text-[#dbe5ff] mb-4"
              value={renameName}
              onChangeText={setRenameName}
              autoFocus
              selectTextOnFocus
              placeholder="New file name"
              placeholderTextColor="#4a5e8a"
            />
            <View className="flex-row gap-3">
              <Pressable
                className="flex-1 rounded-lg border border-[#2b3b63] py-2 items-center"
                onPress={() => setRenameTarget(null)}
              >
                <Text className="text-[#9fb2df]">Cancel</Text>
              </Pressable>
              <Pressable
                className="flex-1 rounded-lg bg-[#2563eb] py-2 items-center"
                onPress={renamePdf}
              >
                <Text className="text-white font-semibold">Rename</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
      <View className="flex-1 rounded-[14px] overflow-hidden border border-[#1f2a44] bg-[#111a2e] items-center justify-center">
        {photo ? (
          <Image
            source={{ uri: photo }}
            className="w-full h-full"
            contentFit="contain"
          />
        ) : (
          <View className="w-full h-full px-3 py-4">
            <Text className="text-[#dbe5ff] text-center text-base font-semibold mb-3">
              Scanned PDF Files
            </Text>

            {scannedPdfs.length === 0 ? (
              <View className="flex-1 items-center justify-center">
                <Text className="text-[#9fb2df] text-center">
                  No scanned PDFs yet. Scan a document to create one.
                </Text>
              </View>
            ) : (
              <ScrollView className="flex-1">
                {scannedPdfs.map((uri) => (
                  <View
                    key={uri}
                    className="mb-2 flex-row items-center rounded-lg border border-[#2b3b63] bg-[#0f1729]"
                  >
                    <Pressable
                      className="flex-1 p-3"
                      onPress={() => openPdf(uri)}
                      onLongPress={() => {
                        setRenameName(
                          uri
                            .split("/")
                            .pop()
                            .replace(/\.pdf$/i, ""),
                        );
                        setRenameTarget({ uri });
                      }}
                    >
                      <Text className="text-[#dbe5ff]" numberOfLines={1}>
                        {uri.split("/").pop()}
                      </Text>
                      <Text
                        className="text-[#8da2d6] text-xs mt-1"
                        numberOfLines={1}
                      >
                        {uri}
                      </Text>
                    </Pressable>
                    <Pressable
                      className="px-4 py-3 items-center justify-center"
                      onPress={() =>
                        Alert.alert(
                          "Delete PDF",
                          "Are you sure you want to delete this file?",
                          [
                            { text: "Cancel", style: "cancel" },
                            {
                              text: "Delete",
                              style: "destructive",
                              onPress: () => deletePdf(uri),
                            },
                          ],
                        )
                      }
                    >
                      <Text className="text-red-400 text-lg">🗑</Text>
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        )}
      </View>

      <Button
        title={isBusy ? "Scanning..." : "Scan Document"}
        onPress={scanDocument}
        disabled={isBusy}
      />
      <Button
        title="Clear Preview"
        onPress={() => {
          setPhoto(null);
          setPdfUri(null);
        }}
      />
      <Button
        title="Share PDF"
        onPress={sharePdf}
        disabled={!pdfUri || isBusy}
      />
      {pdfUri ? <Text className="text-[#9fb2df]">Saved: {pdfUri}</Text> : null}
    </SafeAreaView>
  );
}
