# -*- coding: utf-8 -*-
# Programmer: TONG Wai Kit

"""
配置文件
"""
import os

# 基礎路徑
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.getenv(
    'MARKET3D_DATA_DIR',
    os.path.join(BASE_DIR, 'cv-corpus-21.0-delta-2025-03-14/yue')
)
CLIPS_DIR = os.path.join(DATA_DIR, 'clips')
UPLOAD_DIR = os.getenv('MARKET3D_UPLOAD_DIR', os.path.join(BASE_DIR, 'uploads'))
MODEL_DIR = os.getenv('MARKET3D_MODEL_DIR', os.path.join(BASE_DIR, 'models'))

# 創建必要的目錄
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(MODEL_DIR, exist_ok=True)

# 模型配置
# 使用本地下載的粵語 Whisper 模型（推薦）
WHISPER_MODEL = os.getenv('WHISPER_MODEL', 'alvanlii/whisper-small-cantonese')

# 是否啟用 ASR 模型（語音識別）
# 如果記憶體不足，設置為 False 只使用粵拼比對功能
ENABLE_ASR = os.getenv('ENABLE_ASR', 'true').lower() == 'true'

# 如果本地模型不存在，會自動從 Hugging Face 下載：
# WHISPER_MODEL = "alvanlii/whisper-small-cantonese"  # 粵語專用，CER: 7.93%

# 其他可選模型：
# WHISPER_MODEL = "openai/whisper-small"  # 原版 Whisper，通用中文
# WHISPER_MODEL = "simonl0909/whisper-large-v2-cantonese"  # 更大更準確但較慢
# WHISPER_MODEL = "openai/whisper-tiny"  # 最快但準確度較低
# WHISPER_MODEL = "openai/whisper-base"  # 較小較快
# WHISPER_MODEL = "openai/whisper-medium"  # 更準確但較慢

WAV2VEC2_MODEL = "facebook/wav2vec2-large-xlsr-53"

# 評估配置
CER_THRESHOLD = 0.2  # CER 低於 0.2 視為優秀
SIMILARITY_THRESHOLD = 0.8  # 相似度高於 0.8 視為合格

# 訓練配置
TRAIN_BATCH_SIZE = 8
EVAL_BATCH_SIZE = 8
LEARNING_RATE = 1e-5
NUM_EPOCHS = 10
TRAIN_SPLIT = 0.7
VAL_SPLIT = 0.15
TEST_SPLIT = 0.15

# 音頻配置
SAMPLE_RATE = 16000
MAX_AUDIO_LENGTH = 30  # 秒

# 練習配置
MAX_PRACTICE_SENTENCES = 10  # UI 顯示的練習句子數量（改這裡控制顯示數量）

# Flask 配置
FLASK_HOST = os.getenv('MARKET3D_FLASK_HOST', '0.0.0.0')
FLASK_PORT = int(os.getenv('MARKET3D_FLASK_PORT', '5001'))
FLASK_DEBUG = os.getenv('FLASK_DEBUG', 'false').lower() == 'true'
MAX_CONTENT_LENGTH = 50 * 1024 * 1024  # 50MB
