import { Config } from "@remotion/cli/config";

// Reels Instagram : H.264 4:2:0, AAC. CRF 24 : une minute en 1080×1920 tient sous 16 Mo (limite des vidéos
// WhatsApp, où Hippolyte valide chaque reel) tout en restant nette sur téléphone.
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(92);
Config.setCodec("h264");
Config.setCrf(24);
Config.setPixelFormat("yuv420p");
Config.setAudioCodec("aac");
Config.setAudioBitrate("192k");
