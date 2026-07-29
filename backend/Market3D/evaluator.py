# -*- coding: utf-8 -*-
# Programmer: TONG Wai Kit

"""
語音評估模組
"""
import os
import sys
import numpy as np
import librosa
import soundfile as sf
from jiwer import cer
from Levenshtein import distance as levenshtein_distance

try:
    import pycantonese
except ImportError as exc:
    raise RuntimeError(
        "PyCantonese is required. Install requirements-market3d.txt before starting the API."
    ) from exc

import config


class CantoneseEvaluator:
    """粵語發音評估器"""
    
    def __init__(self, model_path=None):
        """
        初始化評估器
        
        Args:
            model_path: ASR 模型路徑(如果有自訓練模型)
        """
        self.model_path = model_path or config.WHISPER_MODEL
        self.asr_model = None
        self.processor = None
        self.device = "cpu"
        self.model_load_error = None  # 記錄模型載入錯誤
        
        # 只在啟用 ASR 時載入模型
        if config.ENABLE_ASR:
            self._load_asr_model()
        else:
            self.model_load_error = "ASR 已停用 (ENABLE_ASR=false)"
            print("ASR 模型已停用，只使用粵拼比對功能")
    
    def _load_asr_model(self):
        """載入 ASR 模型"""
        try:
            import torch
            from transformers import WhisperProcessor, WhisperForConditionalGeneration
            
            model_source = self.model_path
            print(f"正在載入 Whisper 粵語模型...")
            print(f"模型路徑: {model_source}")
            print(f"路徑存在: {os.path.exists(model_source)}")
            
            if os.path.exists(model_source):
                print(f"從本地載入: {model_source}")
            else:
                print(f"本地路徑不存在，嘗試從 Hugging Face 載入: {model_source}")
            
            # 使用低記憶體模式載入
            self.processor = WhisperProcessor.from_pretrained(model_source)
            self.asr_model = WhisperForConditionalGeneration.from_pretrained(
                model_source,
                torch_dtype=torch.float32,
                low_cpu_mem_usage=False
            )
            
            # 設定為粵語(中文)
            self.asr_model.config.forced_decoder_ids = self.processor.get_decoder_prompt_ids(
                language="zh", 
                task="transcribe"
            )
            
            # 優先使用 CPU 避免 GPU 記憶體問題
            self.device = "cpu"
            self.asr_model = self.asr_model.to(self.device)
            
            # 設置為評估模式以節省記憶體
            self.asr_model.eval()
            
            print(f"✓ 模型已載入到 {self.device}")
            print(f"✓ 模型: {model_source}")
            
        except Exception as e:
            error_msg = f"無法載入 Whisper 模型: {e}"
            print(f"警告：{error_msg}")
            import traceback
            traceback.print_exc()
            print("將使用基礎評估功能(僅粵拼比對)")
            self.asr_model = None
            self.model_load_error = error_msg
    
    def text_to_jyutping(self, text):
        """
        將粵語文字轉換為粵拼
        
        Args:
            text: 粵語文字
            
        Returns:
            粵拼字符串
        """
        if not text or text.strip() == "":
            return ""
        
        try:
            jyutping_result = pycantonese.characters_to_jyutping(text)
            jyutping_strs = []
            
            for item in jyutping_result:
                if isinstance(item, tuple) and len(item) >= 2:
                    jyutping_strs.append(item[1] if item[1] else item[0])
                elif isinstance(item, str):
                    jyutping_strs.append(item)
                else:
                    jyutping_strs.append(str(item))
            
            return " ".join(jyutping_strs)
        except Exception as e:
            print(f"粵拼轉換錯誤: {e}")
            return text
    
    def transcribe_audio(self, audio_path):
        """
        轉錄音頻為文字
        
        Args:
            audio_path: 音頻文件路徑
            
        Returns:
            識別的文字
        """
        if self.asr_model is None:
            return None
        
        try:
            import torch
            import gc
            
            # 載入音頻
            audio, sr = librosa.load(audio_path, sr=config.SAMPLE_RATE)
            
            # 處理音頻
            input_features = self.processor(
                audio, 
                sampling_rate=config.SAMPLE_RATE, 
                return_tensors="pt"
            ).input_features
            
            # 移到對應設備
            input_features = input_features.to(self.device)
            
            # 生成轉錄
            with torch.no_grad():
                predicted_ids = self.asr_model.generate(
                    input_features,
                    max_length=225
                )
            
            # 解碼
            transcription = self.processor.batch_decode(
                predicted_ids, 
                skip_special_tokens=True
            )[0]
            
            # 清理記憶體
            del input_features
            del predicted_ids
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            gc.collect()
            
            return transcription.strip()
            
        except Exception as e:
            print(f"轉錄錯誤: {e}")
            import traceback
            traceback.print_exc()
            return None
    
    def calculate_cer(self, reference, hypothesis):
        """
        計算字錯誤率 (Character Error Rate)
        
        Args:
            reference: 參考文字
            hypothesis: 識別文字
            
        Returns:
            CER 值 (0-1)
        """
        if not reference or not hypothesis:
            return 1.0
        
        try:
            return cer(reference, hypothesis)
        except:
            # 使用 Levenshtein 距離作為備選
            distance = levenshtein_distance(reference, hypothesis)
            return distance / max(len(reference), len(hypothesis))
    
    def calculate_jyutping_similarity(self, jyutping1, jyutping2):
        """
        計算粵拼相似度
        
        Args:
            jyutping1: 粵拼1
            jyutping2: 粵拼2
            
        Returns:
            相似度 (0-1)
        """
        if not jyutping1 or not jyutping2:
            return 0.0
        
        # 去除空格後比較，避免空格差異導致扣分
        # 例如 "ping4 gwo2" 和 "ping4gwo2" 應視為相同
        normalized1 = jyutping1.lower().replace(' ', '')
        normalized2 = jyutping2.lower().replace(' ', '')
        
        # 如果去除空格後完全一致，直接返回 1.0
        if normalized1 == normalized2:
            return 1.0
        
        # 計算編輯距離（用去除空格後的字串）
        distance = levenshtein_distance(normalized1, normalized2)
        max_length = max(len(normalized1), len(normalized2))
        
        if max_length == 0:
            return 1.0
        
        similarity = 1 - (distance / max_length)
        return max(0.0, min(1.0, similarity))
    
    def compare_jyutping_differences(self, expected_jyutping, recognized_jyutping):
        """
        比較兩個粵拼並標記差異
        
        Args:
            expected_jyutping: 預期粵拼
            recognized_jyutping: 識別粵拼
            
        Returns:
            字典包含標記後的粵拼和錯誤位置
        """
        if not expected_jyutping or not recognized_jyutping:
            return {
                'expected_marked': expected_jyutping or '',
                'recognized_marked': recognized_jyutping or '',
                'differences': []
            }
        
        expected_syllables = expected_jyutping.lower().split()
        recognized_syllables = recognized_jyutping.lower().split()
        
        differences = []
        expected_marked = []
        recognized_marked = []
        
        # 使用動態規劃找出最長公共子序列來對齊
        max_len = max(len(expected_syllables), len(recognized_syllables))
        
        for i in range(max_len):
            exp_syl = expected_syllables[i] if i < len(expected_syllables) else None
            rec_syl = recognized_syllables[i] if i < len(recognized_syllables) else None
            
            if exp_syl and rec_syl:
                if exp_syl == rec_syl:
                    expected_marked.append({'text': exp_syl, 'correct': True})
                    recognized_marked.append({'text': rec_syl, 'correct': True})
                else:
                    expected_marked.append({'text': exp_syl, 'correct': False})
                    recognized_marked.append({'text': rec_syl, 'correct': False})
                    differences.append({
                        'position': i,
                        'expected': exp_syl,
                        'recognized': rec_syl
                    })
            elif exp_syl:
                expected_marked.append({'text': exp_syl, 'correct': False})
                differences.append({
                    'position': i,
                    'expected': exp_syl,
                    'recognized': '(缺失)'
                })
            elif rec_syl:
                recognized_marked.append({'text': rec_syl, 'correct': False})
                differences.append({
                    'position': i,
                    'expected': '(多餘)',
                    'recognized': rec_syl
                })
        
        return {
            'expected_marked': expected_marked,
            'recognized_marked': recognized_marked,
            'differences': differences
        }
    
    def evaluate(self, audio_path, expected_text, expected_jyutping=None):
        """
        完整評估音頻
        
        Args:
            audio_path: 音頻文件路徑
            expected_text: 預期文字
            expected_jyutping: 預期粵拼（可選）
            
        Returns:
            評估結果字典
        """
        result = {
            'expected_text': expected_text,
            'expected_jyutping': expected_jyutping or self.text_to_jyutping(expected_text),
            'recognized_text': None,
            'recognized_jyutping': None,
            'cer': None,
            'jyutping_similarity': None,
            'overall_score': 0.0,
            'feedback': '',
            'passed': False
        }
        
        # 1. 語音識別
        if self.asr_model:
            recognized_text = self.transcribe_audio(audio_path)
            if recognized_text:
                result['recognized_text'] = recognized_text
                result['recognized_jyutping'] = self.text_to_jyutping(recognized_text)
                
                # 2. 計算 CER
                result['cer'] = self.calculate_cer(expected_text, recognized_text)
            else:
                print(f"警告：語音識別返回空結果，音頻文件：{audio_path}")
        else:
            error_info = self.model_load_error or "ASR 模型未載入"
            print(f"警告：ASR 模型不可用 - {error_info}")
            result['asr_error'] = error_info
        
        # 3. 如果沒有 ASR，至少提供粵拼比對（需要人工輸入）
        if result['recognized_jyutping']:
            result['jyutping_similarity'] = self.calculate_jyutping_similarity(
                result['expected_jyutping'],
                result['recognized_jyutping']
            )
            
            # 添加粵拼差異分析
            result['jyutping_comparison'] = self.compare_jyutping_differences(
                result['expected_jyutping'],
                result['recognized_jyutping']
            )
        
        # 4. 計算綜合評分
        if result['jyutping_similarity'] is not None:
            result['overall_score'] = result['jyutping_similarity']
        else:
            result['overall_score'] = 0.0
        
        # 5. 判斷是否通過
        result['passed'] = result['overall_score'] >= config.SIMILARITY_THRESHOLD
        
        # 6. 生成反饋
        result['feedback'] = self._generate_feedback(result)
        
        return result
    
    def _generate_feedback(self, result):
        """生成评估反馈"""
        score = result['overall_score']
        
        if result.get('asr_error'):
            return f"语音识别模型未就绪：{result['asr_error']}\n请确认已启用 ASR 并重启服务器。"
        
        if score >= 0.95:
            level = "优秀"
            comment = "发音非常准确！"
        elif score >= 0.85:
            level = "良好"
            comment = "发音很好，继续保持！"
        elif score >= 0.7:
            level = "合格"
            comment = "发音基本正确，还可以再改进。"
        elif score >= 0.5:
            level = "需改进"
            comment = "发音有些偏差，建议多练习。"
        else:
            if result['recognized_text']:
                level = "不合格"
                comment = "发音与预期差异较大，请仔细听标准发音后再试。"
            else:
                level = "无法识别"
                comment = "未能识别到语音内容，请确保麦克风正常工作并清晰发音。"
        
        feedback = f"评级：{level}\n{comment}\n\n"
        
        if result['recognized_text']:
            feedback += f"您说的是：{result['recognized_text']}\n"
            feedback += f"正确答案：{result['expected_text']}\n\n"
        
        if result['cer'] is not None:
            feedback += f"字错误率：{result['cer']:.2%}\n"
        
        if result['jyutping_similarity'] is not None:
            feedback += f"粤拼相似度：{result['jyutping_similarity']:.2%}\n"
        
        feedback += f"\n综合评分：{score:.2%}"
        
        return feedback


# 測試代碼
if __name__ == "__main__":
    evaluator = CantoneseEvaluator()
    
    # 測試粵拼轉換
    text = "我叫小明"
    jyutping = evaluator.text_to_jyutping(text)
    print(f"文字：{text}")
    print(f"粵拼：{jyutping}")
    
    # 測試相似度計算
    jp1 = "ngo5 giu3 siu2 ming4"
    jp2 = "ngo5 giu3 siu2 ming4"
    similarity = evaluator.calculate_jyutping_similarity(jp1, jp2)
    print(f"\n相似度：{similarity:.2%}")
