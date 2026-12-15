"""Local inference only. Input is a mono, 16 kHz, signed 16-bit PCM timeline."""
import json
import sys
from pathlib import Path
import numpy as np
from faster_whisper import WhisperModel

model = WhisperModel(sys.argv[1], device="cpu", compute_type="int8",
                     cpu_threads=2, local_files_only=True)
samples = np.fromfile(sys.argv[2], dtype="<i2").astype(np.float32) / 32768.0
segments, info = model.transcribe(
    samples, language=None if sys.argv[3] == "auto" else sys.argv[3],
    beam_size=3, word_timestamps=True, condition_on_previous_text=False,
    vad_filter=True, vad_parameters={"min_silence_duration_ms": 400},
)
words = []
for segment in segments:
    for word in segment.words or []:
        start = max(0, round(word.start * 1000))
        end = min(len(samples) // 16, round(word.end * 1000))
        if word.word.strip() and end > start:
            words.append(dict(text=word.word, startMs=start, endMs=end,
                              timestampMs=None, confidence=float(word.probability)))
result = json.dumps({"captions": words, "language": info.language})
if len(sys.argv) > 4:
    Path(sys.argv[4]).write_text(result, encoding="utf-8")
else:
    print(result)
