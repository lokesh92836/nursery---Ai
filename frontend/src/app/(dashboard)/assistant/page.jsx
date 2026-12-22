"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { AudioLines, Bot, ExternalLink, Mic, MicOff, Paperclip, Plus, Radio, Send, Sparkles, Volume2, X } from "lucide-react";
import { useLanguage } from "@/features/i18n/language-context";
import { useAuth } from "@/features/auth/auth-context";
import { PageHeader } from "@/components/shared/page-header";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS, invalidateDomainQueries } from "@/lib/query-client";
import { detectScriptLanguage, speechLocaleFor } from "@/features/assistant/voice-utils";
import { importSeedlingCsv } from "@/features/nursery/seedling-csv-import";
import { AgentPlanner } from "@/features/assistant/agent-planner";

const copy = {
  en: { greeting: "Hello! Ask me about your nursery batches, trays, seed inventory or seedling care.", placeholder: "Ask a nursery question...", send: "Send", thinking: "Checking nursery records...", listen: "Listen", newChat: "New chat" },
  te: { greeting: "\u0c28\u0c2e\u0c38\u0c4d\u0c15\u0c3e\u0c30\u0c02! \u0c2e\u0c40 \u0c28\u0c30\u0c4d\u0c38\u0c30\u0c40 \u0c2c\u0c4d\u0c2f\u0c3e\u0c1a\u0c4d\u0c32\u0c41, \u0c1f\u0c4d\u0c30\u0c47\u0c32\u0c41, \u0c35\u0c3f\u0c24\u0c4d\u0c24\u0c28\u0c3e\u0c32\u0c41 \u0c32\u0c47\u0c26\u0c3e \u0c2e\u0c4a\u0c15\u0c4d\u0c15\u0c32 \u0c38\u0c02\u0c30\u0c15\u0c4d\u0c37\u0c23 \u0c17\u0c41\u0c30\u0c3f\u0c02\u0c1a\u0c3f \u0c05\u0c21\u0c17\u0c02\u0c21\u0c3f.", placeholder: "\u0c28\u0c30\u0c4d\u0c38\u0c30\u0c40 \u0c17\u0c41\u0c30\u0c3f\u0c02\u0c1a\u0c3f \u0c05\u0c21\u0c17\u0c02\u0c21\u0c3f...", send: "\u0c2a\u0c02\u0c2a\u0c02\u0c21\u0c3f", thinking: "\u0c28\u0c30\u0c4d\u0c38\u0c30\u0c40 \u0c30\u0c3f\u0c15\u0c3e\u0c30\u0c4d\u0c21\u0c41\u0c32\u0c28\u0c41 \u0c2a\u0c30\u0c3f\u0c36\u0c40\u0c32\u0c3f\u0c38\u0c4d\u0c24\u0c41\u0c28\u0c4d\u0c28\u0c3e\u0c28\u0c41...", listen: "\u0c35\u0c3f\u0c28\u0c02\u0c21\u0c3f", newChat: "\u0c15\u0c4a\u0c24\u0c4d\u0c24 \u0c1a\u0c3e\u0c1f\u0c4d" },
  hi: { greeting: "\u0928\u092e\u0938\u094d\u0924\u0947! \u0905\u092a\u0928\u0940 \u0928\u0930\u094d\u0938\u0930\u0940 \u0915\u0947 \u092c\u0948\u091a, \u091f\u094d\u0930\u0947, \u092c\u0940\u091c \u092f\u093e \u092a\u094c\u0927\u094b\u0902 \u0915\u0940 \u0926\u0947\u0916\u092d\u093e\u0932 \u0915\u0947 \u092c\u093e\u0930\u0947 \u092e\u0947\u0902 \u092a\u0942\u091b\u0947\u0902\u0964", placeholder: "\u0928\u0930\u094d\u0938\u0930\u0940 \u0938\u0947 \u091c\u0941\u0921\u093c\u093e \u0938\u0935\u093e\u0932 \u092a\u0942\u091b\u0947\u0902...", send: "\u092d\u0947\u091c\u0947\u0902", thinking: "\u0928\u0930\u094d\u0938\u0930\u0940 \u0930\u093f\u0915\u0949\u0930\u094d\u0921 \u0926\u0947\u0916 \u0930\u0939\u0947 \u0939\u0948\u0902...", listen: "\u0938\u0941\u0928\u0947\u0902", newChat: "\u0928\u0908 \u091a\u0948\u091f" },
};
const farmerCopy = {
  en: { greeting: "Hello! Ask about crops, planting, soil, irrigation, pests or harvest planning.", placeholder: "Ask a farming question...", thinking: "Preparing farming guidance..." },
  te: { greeting: "\u0c28\u0c2e\u0c38\u0c4d\u0c15\u0c3e\u0c30\u0c02! \u0c2a\u0c02\u0c1f\u0c32\u0c41, \u0c28\u0c3e\u0c1f\u0c21\u0c02, \u0c28\u0c47\u0c32, \u0c28\u0c40\u0c1f\u0c3f \u0c2a\u0c3e\u0c30\u0c41\u0c26\u0c32, \u0c1a\u0c40\u0c21\u0c2a\u0c40\u0c21\u0c32\u0c41 \u0c32\u0c47\u0c26\u0c3e \u0c15\u0c4b\u0c24 \u0c17\u0c41\u0c30\u0c3f\u0c02\u0c1a\u0c3f \u0c05\u0c21\u0c17\u0c02\u0c21\u0c3f.", placeholder: "\u0c35\u0c4d\u0c2f\u0c35\u0c38\u0c3e\u0c2f\u0c02 \u0c17\u0c41\u0c30\u0c3f\u0c02\u0c1a\u0c3f \u0c2e\u0c40 \u0c2a\u0c4d\u0c30\u0c36\u0c4d\u0c28 \u0c05\u0c21\u0c17\u0c02\u0c21\u0c3f...", thinking: "\u0c35\u0c4d\u0c2f\u0c35\u0c38\u0c3e\u0c2f \u0c38\u0c32\u0c39\u0c3e\u0c32\u0c28\u0c41 \u0c38\u0c3f\u0c26\u0c4d\u0c27\u0c02 \u0c1a\u0c47\u0c38\u0c4d\u0c24\u0c41\u0c28\u0c4d\u0c28\u0c3e\u0c28\u0c41..." },
  hi: { greeting: "\u0928\u092e\u0938\u094d\u0924\u0947! \u092b\u0938\u0932\u094b\u0902, \u092c\u0941\u0935\u093e\u0908, \u092e\u093f\u091f\u094d\u091f\u0940, \u0938\u093f\u0902\u091a\u093e\u0908, \u0915\u0940\u091f\u094b\u0902 \u092f\u093e \u0915\u091f\u093e\u0908 \u0915\u0940 \u092f\u094b\u091c\u0928\u093e \u0915\u0947 \u092c\u093e\u0930\u0947 \u092e\u0947\u0902 \u092a\u0942\u091b\u0947\u0902\u0964", placeholder: "\u0916\u0947\u0924\u0940 \u0938\u0947 \u091c\u0941\u0921\u093c\u093e \u0938\u0935\u093e\u0932 \u092a\u0942\u091b\u0947\u0902...", thinking: "\u0916\u0947\u0924\u0940 \u0915\u0947 \u0932\u093f\u090f \u0938\u0932\u093e\u0939 \u0924\u0948\u092f\u093e\u0930 \u0915\u0930 \u0930\u0939\u0947 \u0939\u0948\u0902..." },
};

const voiceCopy = {
  en: { language: "Conversation language", title: "Speak or type", hint: "Choose your language, tap the microphone and speak. Review the transcript before sending.", listening: "Listening… speak now", mic: "Start voice input", stop: "Stop voice input", handsFree: "Send voice automatically", autoSpeak: "Speak replies aloud", manage: "Manage nursery records by chat or voice (complete requests save immediately)", attach: "Attach nursery CSV", remove: "Remove attachment", audio: "Preparing voice reply…", you: "You", fileHint: "CSV attachments import growing spaces and batches when sent. The accompanying text does not change the import.", unsupported: "Voice input is unavailable in this browser. You can type instead.", denied: "Microphone access was denied. Allow access in your browser.", noSpeech: "No speech detected. Try again.", voiceFailed: "Voice input could not start. Check your microphone and connection.", saved: "Saved successfully", record: "Record ID" },
  hi: { language: "बातचीत की भाषा", title: "बोलें या लिखें", hint: "भाषा चुनें, माइक्रोफ़ोन दबाकर बोलें। भेजने से पहले लिखा हुआ संदेश जाँचें।", listening: "सुन रहे हैं… अब बोलें", mic: "बोलना शुरू करें", stop: "बोलना बंद करें", handsFree: "आवाज़ अपने आप भेजें", autoSpeak: "जवाब बोलकर सुनाएँ", manage: "चैट या आवाज़ से नर्सरी रिकॉर्ड प्रबंधित करें (पूरे अनुरोध तुरंत सेव होंगे)", attach: "नर्सरी CSV जोड़ें", remove: "फ़ाइल हटाएँ", audio: "आवाज़ तैयार हो रही है…", you: "आप", fileHint: "CSV भेजने पर स्थान और बैच आयात होते हैं। साथ का संदेश आयात को नहीं बदलता।", unsupported: "इस ब्राउज़र में आवाज़ उपलब्ध नहीं है। आप लिख सकते हैं।", denied: "माइक्रोफ़ोन की अनुमति नहीं मिली। ब्राउज़र में अनुमति दें।", noSpeech: "आवाज़ नहीं मिली। फिर कोशिश करें।", voiceFailed: "माइक्रोफ़ोन और कनेक्शन जाँचें।", saved: "सफलतापूर्वक सेव हुआ", record: "रिकॉर्ड आईडी" },
  te: { language: "సంభాషణ భాష", title: "మాట్లాడండి లేదా టైప్ చేయండి", hint: "భాషను ఎంచుకుని, మైక్రోఫోన్ నొక్కి మాట్లాడండి. పంపే ముందు వచనాన్ని తనిఖీ చేయండి.", listening: "వింటున్నాం… ఇప్పుడు మాట్లాడండి", mic: "మాట్లాడటం ప్రారంభించండి", stop: "మాట్లాడటం ఆపండి", handsFree: "మాటలను స్వయంచాలకంగా పంపండి", autoSpeak: "జవాబులు వినిపించండి", manage: "చాట్ లేదా వాయిస్‌తో నర్సరీ రికార్డులను నిర్వహించండి (పూర్తి అభ్యర్థనలు వెంటనే సేవ్ అవుతాయి)", attach: "నర్సరీ CSV జోడించండి", remove: "ఫైల్ తొలగించండి", audio: "వాయిస్ జవాబు సిద్ధమవుతోంది…", you: "మీరు", fileHint: "CSV పంపినప్పుడు పెరుగుదల స్థలాలు మరియు బ్యాచ్‌లు దిగుమతి అవుతాయి. సందేశం దిగుమతిని మార్చదు.", unsupported: "ఈ బ్రౌజర్‌లో వాయిస్ అందుబాటులో లేదు. టైప్ చేయవచ్చు.", denied: "మైక్రోఫోన్ అనుమతి లేదు. బ్రౌజర్‌లో అనుమతించండి.", noSpeech: "మాటలు వినిపించలేదు. మళ్లీ ప్రయత్నించండి.", voiceFailed: "మైక్రోఫోన్ మరియు కనెక్షన్ తనిఖీ చేయండి.", saved: "విజయవంతంగా సేవ్ అయింది", record: "రికార్డు ఐడీ" },
  ta: { language: "உரையாடல் மொழி", title: "பேசுங்கள் அல்லது தட்டச்சு செய்யுங்கள்", hint: "மொழியைத் தேர்ந்தெடுத்து மைக்ரோஃபோனில் பேசுங்கள். அனுப்பும் முன் உரையைச் சரிபார்க்கவும்.", listening: "கேட்கிறோம்… இப்போது பேசுங்கள்", mic: "பேசத் தொடங்குங்கள்", stop: "பேசுவதை நிறுத்துங்கள்", handsFree: "குரலைத் தானாக அனுப்பு", autoSpeak: "பதில்களைப் படித்துக் காட்டு", manage: "உரை அல்லது குரல் மூலம் நர்சரி பதிவுகளை நிர்வகிக்கவும் (முழுமையான கோரிக்கைகள் உடனே சேமிக்கப்படும்)", attach: "நர்சரி CSV இணை", remove: "கோப்பை நீக்கு", audio: "குரல் பதில் தயாராகிறது…", you: "நீங்கள்", fileHint: "CSV அனுப்பும்போது வளர்ப்பு இடங்களும் தொகுதிகளும் இறக்குமதி செய்யப்படும். உரை இறக்குமதியை மாற்றாது.", unsupported: "இந்த உலாவியில் குரல் உள்ளீடு இல்லை. தட்டச்சு செய்யலாம்.", denied: "மைக்ரோஃபோன் அனுமதி மறுக்கப்பட்டது. உலாவியில் அனுமதிக்கவும்.", noSpeech: "குரல் கேட்கவில்லை. மீண்டும் முயற்சிக்கவும்.", voiceFailed: "மைக்ரோஃபோன் மற்றும் இணைப்பைச் சரிபார்க்கவும்.", saved: "வெற்றிகரமாகச் சேமிக்கப்பட்டது", record: "பதிவு ஐடி" },
  kn: { language: "ಸಂಭಾಷಣೆಯ ಭಾಷೆ", title: "ಮಾತನಾಡಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ", hint: "ಭಾಷೆ ಆಯ್ಕೆ ಮಾಡಿ ಮೈಕ್ರೋಫೋನ್ ಒತ್ತಿ ಮಾತನಾಡಿ. ಕಳುಹಿಸುವ ಮೊದಲು ಪಠ್ಯವನ್ನು ಪರಿಶೀಲಿಸಿ.", listening: "ಕೇಳುತ್ತಿದ್ದೇವೆ… ಈಗ ಮಾತನಾಡಿ", mic: "ಮಾತನಾಡಲು ಪ್ರಾರಂಭಿಸಿ", stop: "ಮಾತನಾಡುವುದನ್ನು ನಿಲ್ಲಿಸಿ", handsFree: "ಧ್ವನಿಯನ್ನು ಸ್ವಯಂಚಾಲಿತವಾಗಿ ಕಳುಹಿಸಿ", autoSpeak: "ಉತ್ತರಗಳನ್ನು ಓದಿ ಹೇಳಿ", manage: "ಚಾಟ್ ಅಥವಾ ಧ್ವನಿ ಮೂಲಕ ನರ್ಸರಿ ದಾಖಲೆಗಳನ್ನು ನಿರ್ವಹಿಸಿ (ಪೂರ್ಣ ವಿನಂತಿಗಳು ತಕ್ಷಣ ಉಳಿಯುತ್ತವೆ)", attach: "ನರ್ಸರಿ CSV ಲಗತ್ತಿಸಿ", remove: "ಕಡತ ತೆಗೆದುಹಾಕಿ", audio: "ಧ್ವನಿ ಉತ್ತರ ಸಿದ್ಧವಾಗುತ್ತಿದೆ…", you: "ನೀವು", fileHint: "CSV ಕಳುಹಿಸಿದಾಗ ಬೆಳೆಯುವ ಸ್ಥಳಗಳು ಮತ್ತು ಬ್ಯಾಚ್‌ಗಳು ಆಮದಾಗುತ್ತವೆ. ಸಂದೇಶವು ಆಮದನ್ನು ಬದಲಾಯಿಸುವುದಿಲ್ಲ.", unsupported: "ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಧ್ವನಿ ಇನ್‌ಪುಟ್ ಲಭ್ಯವಿಲ್ಲ. ಟೈಪ್ ಮಾಡಬಹುದು.", denied: "ಮೈಕ್ರೋಫೋನ್ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ. ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಅನುಮತಿಸಿ.", noSpeech: "ಮಾತು ಕೇಳಿಸಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.", voiceFailed: "ಮೈಕ್ರೋಫೋನ್ ಮತ್ತು ಸಂಪರ್ಕ ಪರಿಶೀಲಿಸಿ.", saved: "ಯಶಸ್ವಿಯಾಗಿ ಉಳಿಸಲಾಗಿದೆ", record: "ದಾಖಲೆ ಐಡಿ" },
};

copy.ta = { greeting: "வணக்கம்! நர்சரி தொகுதிகள், விதைகள் அல்லது செடிப் பராமரிப்பு பற்றி கேளுங்கள்.", placeholder: "உங்கள் கேள்வியைத் தட்டச்சு செய்யுங்கள்...", send: "அனுப்பு", thinking: "பதிலைத் தயாரிக்கிறோம்...", listen: "கேளுங்கள்", newChat: "புதிய உரையாடல்" };
copy.kn = { greeting: "ನಮಸ್ಕಾರ! ನರ್ಸರಿ ಬ್ಯಾಚ್‌ಗಳು, ಬೀಜಗಳು ಅಥವಾ ಸಸಿ ಆರೈಕೆ ಬಗ್ಗೆ ಕೇಳಿ.", placeholder: "ನಿಮ್ಮ ಪ್ರಶ್ನೆಯನ್ನು ಟೈಪ್ ಮಾಡಿ...", send: "ಕಳುಹಿಸಿ", thinking: "ಉತ್ತರ ಸಿದ್ಧಪಡಿಸಲಾಗುತ್ತಿದೆ...", listen: "ಕೇಳಿ", newChat: "ಹೊಸ ಚಾಟ್" };
farmerCopy.ta = { greeting: "வணக்கம்! பயிர்கள், மண், நீர்ப்பாசனம் அல்லது அறுவடை பற்றி கேளுங்கள்.", placeholder: "விவசாயம் பற்றி கேளுங்கள்...", thinking: "பதிலைத் தயாரிக்கிறோம்..." };
farmerCopy.kn = { greeting: "ನಮಸ್ಕಾರ! ಬೆಳೆಗಳು, ಮಣ್ಣು, ನೀರಾವರಿ ಅಥವಾ ಕೊಯ್ಲಿನ ಬಗ್ಗೆ ಕೇಳಿ.", placeholder: "ಕೃಷಿಯ ಬಗ್ಗೆ ಕೇಳಿ...", thinking: "ಉತ್ತರ ಸಿದ್ಧಪಡಿಸಲಾಗುತ್ತಿದೆ..." };

export default function AssistantPage() {
  const { language } = useLanguage();
  const { isLoading, isAuthenticated, role } = useAuth();
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const inputRef = useRef("");
  inputRef.current = input;
  const [attachment, setAttachment] = useState(null);
  const [importProgress, setImportProgress] = useState("");
  const fileInput = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [manageMode, setManageMode] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [voiceModeLang, setVoiceModeLang] = useState("");
  const recognition = useRef(null), autoSpeakRef = useRef(true), handsFreeRef = useRef(false), audioRef = useRef(null), speechVersion = useRef(0);
  const [audioSrc, setAudioSrc] = useState(""), [speechLoading, setSpeechLoading] = useState(false);
  const generation = useRef(0), conversation = useRef(null);
  const isFarmer = role === "farmer";
  const uiFallbackLang = ["en", "hi", "te", "ta", "kn"].includes(language) ? language : "en";
  const conversationLang = voiceModeLang || uiFallbackLang;
  const text = { ...copy[conversationLang], ...(isFarmer ? farmerCopy[conversationLang] : {}), ...voiceCopy[conversationLang] };

  useEffect(() => { if (conversation.current) conversation.current.scrollTop = conversation.current.scrollHeight; }, [messages, busy]);
  useEffect(() => () => { speechVersion.current += 1; recognition.current?.abort(); window.speechSynthesis?.cancel(); audioRef.current?.pause(); }, []);
  useEffect(() => {
    recognition.current?.abort(); recognition.current = null; setListening(false); setVoiceError("");
    speechVersion.current += 1; setAudioSrc(""); setSpeechLoading(false);
    audioRef.current?.pause(); window.speechSynthesis?.cancel();
    setSpeaking(false);
  }, [language, voiceModeLang]);

  const cloudSpeech = useCallback(async (message, version) => {
    if (message.text.length > 3000) { setVoiceError("This reply is too long for cloud voice. Ask a shorter question or read the reply on screen."); return; }
    setSpeechLoading(true);
    try {
      const audio = await apiClient.nurserySpeech({ text: message.text, language: message.language || uiFallbackLang });
      if (version !== speechVersion.current) return;
      setAudioSrc(`data:${audio.content_type};base64,${audio.audio}`);
    } catch (err) { if (version === speechVersion.current) setVoiceError(err.message || "Cloud voice is unavailable. Try again."); }
    finally { if (version === speechVersion.current) setSpeechLoading(false); }
  }, [uiFallbackLang]);

  const speak = useCallback(async (message) => {
    const version = ++speechVersion.current;
    audioRef.current?.pause(); setAudioSrc(""); setVoiceError(""); setSpeechLoading(false); window.speechSynthesis?.cancel(); setSpeaking(false);
    const selected = message.language || uiFallbackLang;
    const lang = speechLocaleFor(selected);
    const voices = window.speechSynthesis?.getVoices() || [];
    const voice = voices.find(item => item.lang.toLowerCase() === lang.toLowerCase()) || voices.find(item => item.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
    if (voice && "speechSynthesis" in window) {
      const utterance = new SpeechSynthesisUtterance(message.text);
      utterance.lang = lang;
      utterance.voice = voice;
      utterance.onstart = () => { if (version === speechVersion.current) setSpeaking(true); };
      utterance.onend = () => { if (version === speechVersion.current) setSpeaking(false); };
      utterance.onerror = () => { if (version === speechVersion.current) { setSpeaking(false); void cloudSpeech(message, version); } };
      window.speechSynthesis.speak(utterance);
      return;
    }
    await cloudSpeech(message, version);
  }, [cloudSpeech, uiFallbackLang]);

  const submitQuestion = useCallback(async (rawQuestion) => {
    const question = rawQuestion.trim();
    if (!question || busy) return;
    recognition.current?.abort(); recognition.current = null; setListening(false);
    const resolvedLanguage = voiceModeLang || detectScriptLanguage(question, uiFallbackLang);
    const version = generation.current;
    const historyPayload = messages.slice(-8).map(message => ({ role: message.role, content: message.text.slice(0, 2500) }));
    setMessages(old => [...old, { role: "user", text: question, language: resolvedLanguage }]);
    setInput(""); setError(""); setBusy(true);
    try {
      const response = await (manageMode && !isFarmer ? apiClient.prepareNurseryAction : apiClient.askNurseryAssistant)({ message: question, language: resolvedLanguage, history: historyPayload });
      if (version === generation.current) {
        let replyText = response.answer;
        if (response.action) {
          const handlers = { create_space: apiClient.createNurseryShed, create_batch: apiClient.createNurseryBatch, create_seed_lot: apiClient.createSeedLot, save_listing: apiClient.saveMarketplaceListing, set_listing_visibility: payload => apiClient.setMarketplaceVisibility(payload.batch_id, payload.published), create_order: apiClient.createNurseryOrder, create_issue: apiClient.createNurseryIssue, update_space: payload => apiClient.updateNurseryShed(payload.target_id, payload.record), update_batch: payload => apiClient.updateNurseryBatch(payload.target_id, payload.record), update_seed_lot: payload => apiClient.updateSeedLot(payload.target_id, payload.record) };
          const handler = handlers[response.action.type];
          if (!handler) throw new Error("This action is not supported.");
          const result = await handler(response.action.payload);
          const details = Object.entries(response.action.payload.changes || response.action.payload).filter(([, value]) => value !== null && value !== "" && typeof value !== "object").map(([key, value]) => `${key.replaceAll("_", " ")}: ${value}`).join("; ");
          replyText = `${voiceCopy[resolvedLanguage].saved}.${result?.id ? ` ${voiceCopy[resolvedLanguage].record}: ${result.id}.` : ""}\n${details}`;
        }
        const reply = {
          role: "assistant",
          text: replyText.replace(/\*/g, ""),
          asOf: response.as_of,
          truncated: response.truncated,
          language: resolvedLanguage,
          citations: Array.isArray(response.citations) ? response.citations : [],
        };
        setMessages(old => [...old, reply]);
        if (autoSpeakRef.current || handsFreeRef.current) void speak(reply);
      }
    } catch (err) {
      if (version === generation.current) {
        setError(`${err.message || "Could not complete the request."} If a save was interrupted, check your records before retrying.`);
        setMessages(old => old.slice(0, -1));
        setInput(question);
      }
    } finally {
      if (version === generation.current) setBusy(false);
    }
  }, [busy, messages, speak, voiceModeLang, uiFallbackLang, manageMode, isFarmer]);

  function startVoice() {
    if (listening) { recognition.current?.stop(); return; }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) { setVoiceError(text.unsupported); return; }
    const instance = new Recognition(); recognition.current = instance;
    const recLang = conversationLang;
    instance.lang = speechLocaleFor(recLang);
    instance.interimResults = false; instance.continuous = false;
    let combinedQuestion = inputRef.current.trim();
    let captured = "";
    instance.onresult = event => {
      const transcript = Array.from(event.results).map(result => result[0]?.transcript || "").join(" ").trim();
      if (transcript) {
        captured = transcript;
        combinedQuestion = `${combinedQuestion}${combinedQuestion ? " " : ""}${transcript}`.slice(0, 2500);
        setInput(old => `${old}${old.trim() ? " " : ""}${transcript}`.slice(0, 2500));
      }
    };
    instance.onerror = event => { if (event.error === "aborted") return; setVoiceError(event.error === "not-allowed" || event.error === "service-not-allowed" ? text.denied : event.error === "no-speech" ? text.noSpeech : text.voiceFailed); };
    instance.onend = () => {
      if (recognition.current === instance) { recognition.current = null; setListening(false); }
      if (handsFreeRef.current && captured) {
        void submitQuestion(combinedQuestion || captured);
      }
    };
    setVoiceError(""); setAutoSpeak(true); autoSpeakRef.current = true;
    try { instance.start(); setListening(true); } catch { recognition.current = null; setVoiceError(text.voiceFailed); }
  }

  function newChat() {
    generation.current += 1; setMessages([]); setInput(""); setAttachment(null); setError(""); setBusy(false); setImportProgress("");
    recognition.current?.abort(); recognition.current = null; setListening(false); setVoiceError("");
    speechVersion.current += 1; setAudioSrc(""); setSpeechLoading(false);
    audioRef.current?.pause(); window.speechSynthesis?.cancel(); setSpeaking(false);
  }

  async function send(event) {
    event.preventDefault();
    if (attachment && !isFarmer) {
      const file = attachment;
      const note = input.trim();
      const importGen = generation.current;
      setMessages(old => [...old, { role: "user", text: `${note ? `${note}\n` : ""}Attached CSV: ${file.name}`, language: uiFallbackLang }]);
      setAttachment(null); setInput(""); setError(""); setBusy(true);
      try {
        const report = await importSeedlingCsv(
          file,
          async () => {
            await invalidateDomainQueries(queryClient, [QUERY_KEYS.nurseryBatches, QUERY_KEYS.nurserySheds]);
          },
          setImportProgress,
        );
        if (importGen !== generation.current) return;
        const reply = { role: "assistant", text: `${report.summary}${report.errors.length ? `\n${report.errors.join("\n")}` : ""}${note ? "\nThe message is shown for context; the import uses the CSV fields." : ""}`, language: "en" };
        setMessages(old => [...old, reply]);
        if (autoSpeakRef.current || handsFreeRef.current) void speak(reply);
      } finally {
        if (importGen === generation.current) {
          setImportProgress("");
          setBusy(false);
        }
      }
      return;
    }
    await submitQuestion(input);
  }

  if (isLoading) return <p>Loading your assistant...</p>;
  if (!isAuthenticated) return <div className="rounded-xl border bg-white p-6"><h1 className="font-semibold">Sign in required</h1><p className="mt-2 text-sm text-slate-600">Sign in to use the KrishiNest assistant.</p><Link href="/login" className="mt-3 inline-block text-sm text-green-800 underline">Sign in</Link></div>;
  if (!isFarmer && role !== "nursery") return <div role="alert" className="rounded-xl border bg-white p-6"><h1 className="font-semibold">Assistant access unavailable</h1><p className="mt-2 text-sm text-slate-600">The assistant is available to farmers and nursery owners.</p></div>;

  return <div className="space-y-6">
    <PageHeader
      title={isFarmer ? "Farming assistant" : "Nursery assistant"}
      description={isFarmer ? "Crop care and farm planning in your selected language." : "Nursery guidance and record management in your selected language."}
      breadcrumbs={[{ label: isFarmer ? "Farm" : "Nursery", href: isFarmer ? "/farmer" : "/nursery" }, { label: "Assistant" }]}
      actions={<div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm font-medium text-green-900">{text.language}<select aria-label={text.language} disabled={busy} value={conversationLang} onChange={e => setVoiceModeLang(e.target.value)} className="rounded-lg border bg-white px-3 py-2 text-sm">
          <option value="en">English</option>
          <option value="te">తెలుగు (Telugu)</option>
          <option value="hi">हिन्दी (Hindi)</option>
          <option value="ta">தமிழ் (Tamil)</option>
          <option value="kn">ಕನ್ನಡ (Kannada)</option>
        </select></label>
        <button type="button" disabled={busy} onClick={newChat} className="flex items-center gap-1 rounded-lg border bg-white px-3 py-2 text-sm disabled:opacity-50"><Plus size={16}/>{text.newChat}</button>
      </div>}
    />
    <div className="rounded-lg border border-green-100 bg-green-50 p-3 text-sm text-green-900">
      {isFarmer ? "Saved land, plot and crop details may be included to answer your question. Precise coordinates and private notes are not sent." : "Matching nursery page guidance, verified horticulture sources with URLs, and relevant owner records are retrieved for each question. Customer names and coordinates are excluded."}
    </div>

    {!isFarmer && <AgentPlanner />}
    {!isFarmer && <label className="flex items-center gap-2 rounded-lg border bg-white p-3 text-sm"><input type="checkbox" disabled={busy} checked={manageMode} onChange={e => setManageMode(e.target.checked)}/> {text.manage}</label>}

    <section className="overflow-hidden rounded-2xl border border-[#dce9df] bg-white shadow-[0_12px_36px_-20px_rgba(10,80,48,0.24)]">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dce9df] bg-gradient-to-r from-[#edf7ee] via-[#f8fbf7] to-[#edf5ef] px-4 py-5 sm:px-6">
        <div className="flex min-w-0 items-center gap-4">
          <button
            type="button"
            disabled={busy}
            onClick={startVoice}
            aria-pressed={listening}
            aria-label={listening ? text.stop : text.mic}
            className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full ring-8 transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-green-400 ${listening ? "animate-pulse bg-red-600 text-white ring-red-100" : "bg-[#0A5030] text-white ring-[#d8eddd] hover:bg-[#083f25]"} disabled:opacity-50`}
          >
            {listening ? <MicOff size={24}/> : <Mic size={24}/>}
          </button>
          <div>
            <div className="mb-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#48735a]"><AudioLines size={14}/> {conversationLang.toUpperCase()}</div>
            <p className="text-base font-semibold text-[#17251D]">{listening ? text.listening : text.title}</p>
            <p className="mt-1 max-w-xl text-xs leading-5 text-[#53685b]">{text.hint}</p>
          </div>
        </div>
        <label className="ml-1 flex cursor-pointer items-center gap-2 rounded-full border border-[#c8dfcc] bg-white px-4 py-2.5 text-xs font-medium text-[#0A5030] shadow-sm">
          <input
            type="checkbox"
            className="accent-[#0A5030]"
            checked={handsFree}
            onChange={e => {
              const next = e.target.checked;
              setHandsFree(next); handsFreeRef.current = next;
              if (next) { setAutoSpeak(true); autoSpeakRef.current = true; }
            }}
          />
          <Radio size={14}/> {text.handsFree}
        </label>
      </div>

      <div ref={conversation} className="h-[min(52vh,560px)] min-h-[300px] space-y-5 overflow-y-auto bg-[#f9fbf8] px-4 py-6 sm:px-6" aria-live="polite" aria-relevant="additions">
        <div className="max-w-2xl rounded-2xl rounded-tl-sm border border-[#e1ece2] bg-white p-4 text-sm leading-6 text-[#243a2a] shadow-sm">
          <span className="mb-2 flex items-center gap-2 font-semibold text-green-800"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-green-100"><Sparkles size={15}/></span> KrishiNest AI</span>
          {text.greeting}
        </div>
        {messages.map((message, index) => <div key={index} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
          <div className={`max-w-[90%] whitespace-pre-wrap break-words rounded-2xl p-4 text-sm leading-6 shadow-sm sm:max-w-2xl ${message.role === "user" ? "rounded-tr-sm bg-[#0A5030] text-white" : "rounded-tl-sm border border-[#e1ece2] bg-white text-slate-800"}`}>
            <div className="mb-2 flex items-center justify-between gap-5 text-xs opacity-80">
              <span>{message.role === "user" ? text.you : "KrishiNest AI"}{message.language ? ` · ${message.language.toUpperCase()}` : ""}</span>
              {message.role === "assistant" && <button type="button" onClick={() => speak(message)} className="flex items-center gap-1.5 rounded-full border border-green-200 bg-green-50 px-3 py-1 font-medium text-green-900 hover:bg-green-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600"><Volume2 size={14}/>{text.listen}</button>}
            </div>
            {message.text}
            {Array.isArray(message.citations) && message.citations.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[#E2E8E3] pt-2">
                {message.citations.map((cite, cIdx) => (
                  <a key={cIdx} href={cite.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full border border-[#b9dcc2] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#0A5030] hover:underline">
                    {cite.source_name} <ExternalLink size={11}/>
                  </a>
                ))}
              </div>
            )}
            {message.asOf && <p className="mt-3 text-xs text-slate-500">{isFarmer ? "Farmer" : "Nursery"} snapshot: {new Date(message.asOf).toLocaleString()}{message.truncated ? " - some records omitted" : ""}</p>}
          </div>
        </div>)}
        {busy && <div role="status" className="inline-flex items-center gap-3 rounded-2xl border border-[#e1ece2] bg-white px-4 py-3 text-sm text-slate-600 shadow-sm"><span className="flex gap-1" aria-hidden="true"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-700"/><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-700"/><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-700"/></span>{importProgress || text.thinking}</div>}
      </div>

      <div className="border-t border-[#e1ece2] bg-white px-4 pb-4 pt-2 sm:px-6 sm:pb-5">
      {speechLoading && <p role="status" className="mt-3 text-sm text-slate-500">{text.audio}</p>}
      {speaking && <div className="mt-3 inline-flex items-center gap-3 rounded-full bg-green-50 px-4 py-2 text-sm text-green-900"><AudioLines size={17} className="animate-pulse"/><span>{text.autoSpeak}</span><button type="button" onClick={() => { speechVersion.current += 1; window.speechSynthesis?.cancel(); setSpeaking(false); }} className="rounded-full border border-green-200 bg-white px-3 py-1 text-xs font-medium hover:bg-green-100" aria-label="Stop voice playback"><X size={14}/></button></div>}
      {audioSrc && <div className="mt-3 flex items-center gap-3 rounded-xl border border-green-100 bg-green-50 px-3 py-2"><Volume2 size={18} className="shrink-0 text-green-800"/><audio ref={audioRef} controls autoPlay className="h-10 min-w-0 flex-1" src={audioSrc}>Your browser does not support audio playback.</audio><button type="button" onClick={() => { audioRef.current?.pause(); setAudioSrc(""); }} aria-label="Close voice playback" className="rounded-full p-1 text-green-900 hover:bg-green-100"><X size={17}/></button></div>}
      {voiceError && <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{voiceError}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {attachment && <div className="mt-3 flex items-center gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900"><Paperclip size={16}/><span className="min-w-0 flex-1 truncate">{attachment.name}</span><button type="button" onClick={() => setAttachment(null)} aria-label={text.remove}><X size={16}/></button></div>}
      <form onSubmit={send} className="mt-3 flex gap-2 rounded-xl border border-[#dce9df] bg-[#f9fbf8] p-1.5 focus-within:border-green-500 focus-within:ring-2 focus-within:ring-green-100">
        {!isFarmer && <><input ref={fileInput} type="file" accept=".csv,text/csv" className="sr-only" aria-label={text.attach} onChange={e => { setAttachment(e.target.files?.[0] || null); e.target.value = ""; }}/><button type="button" disabled={busy} onClick={() => fileInput.current?.click()} aria-label={text.attach} title={text.attach} className="rounded-lg border px-3 py-2 text-green-900 disabled:opacity-50"><Paperclip size={18}/></button></>}
        <label className="sr-only" htmlFor="assistant-question">Question</label>
        <input id="assistant-question" className="min-w-0 flex-1 bg-transparent px-2 py-2 text-sm outline-none" value={input} onChange={e => setInput(e.target.value)} maxLength={2500} placeholder={text.placeholder}/>
        <button type="submit" disabled={busy || (!input.trim() && !attachment)} className="flex items-center gap-2 rounded-lg bg-green-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Send size={16}/>{text.send}</button>
      </form>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={autoSpeak} onChange={e => { setAutoSpeak(e.target.checked); autoSpeakRef.current = e.target.checked; if (!e.target.checked) { speechVersion.current += 1; setAudioSrc(""); setSpeechLoading(false); audioRef.current?.pause(); window.speechSynthesis?.cancel(); setSpeaking(false); } }}/>
          {text.autoSpeak}
        </label>
      </div>
      <p className="mt-2 text-xs text-slate-500">When a device voice is unavailable, reply text is sent to OpenRouter for cloud speech. AI answers cite retrieved nursery sources when available; verify critical decisions with your records and a local agricultural expert.</p>
      {!isFarmer && <p className="mt-1 text-xs text-slate-500">{text.fileHint}</p>}
      </div>
    </section>
  </div>;
}
