# -*- coding: utf-8 -*-
# Programmer: TONG Wai Kit

"""
Flask 後端 API 服務器
"""
import os
import json
import random
from datetime import datetime, timedelta
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
from werkzeug.utils import secure_filename
import uuid

import config
from evaluator import CantoneseEvaluator

# 初始化 Flask
app = Flask(__name__)
CORS(app)
app.config['MAX_CONTENT_LENGTH'] = config.MAX_CONTENT_LENGTH
app.config['UPLOAD_FOLDER'] = config.UPLOAD_DIR

# 用戶數據文件路徑
USERS_DATA_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'users_data.json')

# 全域評估器（單例模式）
_evaluator = None

def get_evaluator():
    """獲取評估器單例"""
    global _evaluator
    if _evaluator is None:
        model_path = config.WHISPER_MODEL
        print(f"初始化評估器，模型路徑: {model_path}")
        print(f"模型路徑存在: {os.path.exists(model_path)}")
        _evaluator = CantoneseEvaluator(model_path=model_path)
    return _evaluator

# ==================== 用戶數據管理 ====================

def load_users_data():
    """載入用戶數據"""
    try:
        with open(USERS_DATA_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return {"users": {}}

def save_users_data(data):
    """保存用戶數據"""
    with open(USERS_DATA_FILE, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

# ==================== 用戶 API ====================

@app.route('/api/user/login', methods=['POST'])
def user_login():
    """用戶登入"""
    try:
        data = request.get_json()
        username = data.get('username', '').strip()
        if not username:
            return jsonify({'success': False, 'error': '請輸入用戶名'}), 400

        users_data = load_users_data()
        # 根據用戶名查找
        for user_id, user_info in users_data.get('users', {}).items():
            if user_info.get('username', '').lower() == username.lower():
                user_info['user_id'] = user_id
                return jsonify({
                    'success': True,
                    'user_id': user_id,
                    'user': user_info
                })

        return jsonify({'success': False, 'error': '用戶不存在，請先註冊'}), 404
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/user/register', methods=['POST'])
def user_register():
    """用戶註冊"""
    try:
        data = request.get_json()
        username = data.get('username', '').strip()
        if not username:
            return jsonify({'success': False, 'error': '請輸入用戶名'}), 400
        if len(username) < 2:
            return jsonify({'success': False, 'error': '用戶名至少需要 2 個字符'}), 400

        users_data = load_users_data()
        # 檢查用戶名是否已存在
        for uid, uinfo in users_data.get('users', {}).items():
            if uinfo.get('username', '').lower() == username.lower():
                return jsonify({'success': False, 'error': '用戶名已存在'}), 409

        # 創建新用戶
        user_id = uuid.uuid4().hex[:8]
        avatar_colors = ['#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7', '#DDA0DD', '#FF6B6B', '#C39BD3']
        new_user = {
            'username': username,
            'total_xp': 0,
            'week_xp': 0,
            'avatar_color': random.choice(avatar_colors),
            'created_at': datetime.now().isoformat(),
            'practice_count': 0,
            'best_score': 0,
            'week_start': datetime.now().strftime('%Y-%m-%d')
        }

        if 'users' not in users_data:
            users_data['users'] = {}
        users_data['users'][user_id] = new_user
        save_users_data(users_data)

        return jsonify({'success': True, 'user_id': user_id, 'user': new_user})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/user/<user_id>', methods=['GET'])
def get_user(user_id):
    """獲取用戶信息"""
    try:
        users_data = load_users_data()
        user = users_data.get('users', {}).get(user_id)
        if not user:
            return jsonify({'success': False, 'error': '用戶不存在'}), 404
        user['user_id'] = user_id
        # 計算 week_xp（如果沒有的話）
        if 'week_xp' not in user:
            user['week_xp'] = user.get('total_xp', 0)
        return jsonify({'success': True, 'user': user})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/user/<user_id>/xp', methods=['POST'])
def add_user_xp(user_id):
    """添加用戶 XP"""
    try:
        data = request.get_json()
        xp = data.get('xp', 0)
        score = data.get('score', 0)

        users_data = load_users_data()
        user = users_data.get('users', {}).get(user_id)
        if not user:
            return jsonify({'success': False, 'error': '用戶不存在'}), 404

        # 更新 XP
        user['total_xp'] = user.get('total_xp', 0) + xp
        user['week_xp'] = user.get('week_xp', 0) + xp
        user['practice_count'] = user.get('practice_count', 0) + 1
        if score > user.get('best_score', 0):
            user['best_score'] = score

        save_users_data(users_data)

        # 計算聯賽
        leagues = [
            {'name': '青銅聯賽', 'min_xp': 0, 'icon': '🥉'},
            {'name': '白銀聯賽', 'min_xp': 100, 'icon': '🥈'},
            {'name': '黃金聯賽', 'min_xp': 300, 'icon': '🥇'},
            {'name': '翡翠聯賽', 'min_xp': 600, 'icon': '💎'},
            {'name': '藍寶石聯賽', 'min_xp': 1000, 'icon': '💠'},
            {'name': '紅寶石聯賽', 'min_xp': 1500, 'icon': '❤️'},
            {'name': '鑽石聯賽', 'min_xp': 2500, 'icon': '💎'},
        ]
        current_league = leagues[0]
        old_xp = user['total_xp'] - xp
        league_up = False
        for league in reversed(leagues):
            if user['total_xp'] >= league['min_xp']:
                current_league = league
                if old_xp < league['min_xp']:
                    league_up = True
                break

        return jsonify({
            'success': True,
            'total_xp': user['total_xp'],
            'week_xp': user['week_xp'],
            'league': current_league,
            'league_up': league_up
        })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/leaderboard', methods=['GET'])
def get_leaderboard():
    """獲取排行榜"""
    try:
        users_data = load_users_data()
        leagues = [
            {'name': '青銅聯賽', 'min_xp': 0, 'color': '#CD7F32', 'icon': '🥉'},
            {'name': '白銀聯賽', 'min_xp': 100, 'color': '#C0C0C0', 'icon': '🥈'},
            {'name': '黃金聯賽', 'min_xp': 300, 'color': '#FFD700', 'icon': '🥇'},
            {'name': '翡翠聯賽', 'min_xp': 600, 'color': '#50C878', 'icon': '💎'},
            {'name': '藍寶石聯賽', 'min_xp': 1000, 'color': '#0F52BA', 'icon': '💠'},
            {'name': '紅寶石聯賽', 'min_xp': 1500, 'color': '#E0115F', 'icon': '❤️'},
            {'name': '鑽石聯賽', 'min_xp': 2500, 'color': '#B9F2FF', 'icon': '💎'},
        ]

        leaderboard = []
        for uid, uinfo in users_data.get('users', {}).items():
            total_xp = uinfo.get('total_xp', 0)
            week_xp = uinfo.get('week_xp', total_xp)
            # 計算所在聯賽
            user_league = leagues[0]
            for lg in reversed(leagues):
                if total_xp >= lg['min_xp']:
                    user_league = lg
                    break
            leaderboard.append({
                'user_id': uid,
                'username': uinfo.get('username', ''),
                'total_xp': total_xp,
                'week_xp': week_xp,
                'avatar_color': uinfo.get('avatar_color', '#4ECDC4'),
                'league': user_league
            })

        leaderboard.sort(key=lambda x: x['total_xp'], reverse=True)

        # 計算本週剩餘天數
        today = datetime.now()
        days_until_reset = 7 - today.weekday()
        if days_until_reset == 0:
            days_until_reset = 7

        return jsonify({
            'success': True,
            'leaderboard': leaderboard[:50],
            'days_until_reset': days_until_reset
        })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500

# 允許的文件格式
ALLOWED_EXTENSIONS = {'mp3', 'mp4', 'wav', 'webm', 'm4a', 'ogg'}


def allowed_file(filename):
    """檢查文件格式是否允許"""
    return '.' in filename and \
           filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS


@app.route('/')
def index():
    """首頁 - 街市遊戲"""
    return send_from_directory('.', 'market3d.html')


@app.route('/market3d')
def market3d():
    """3D 街市遊戲"""
    return send_from_directory('.', 'market3d.html')


@app.route('/src/assets/Market/<path:filename>')
def serve_market_assets(filename):
    """提供 3D 模型 GLB 檔案"""
    return send_from_directory('src/assets/Market', filename)


@app.route('/src/sound/<path:filename>')
def serve_sound_assets(filename):
    """提供音效檔案"""
    return send_from_directory('src/sound', filename)


@app.route('/practice')
def practice():
    """練習頁面"""
    return send_from_directory('.', 'index.html')


@app.route('/api/evaluate', methods=['POST'])
def evaluate_pronunciation():
    """
    評估發音
    
    POST 參數:
        - audio: 音頻文件
        - expected_text: 預期文字
        - expected_jyutping: 預期粵拼（可選）
    
    返回:
        JSON 格式的評估結果
    """
    try:
        # 檢查是否有文件
        if 'audio' not in request.files:
            return jsonify({
                'success': False,
                'error': '沒有上傳音頻文件'
            }), 400
        
        audio_file = request.files['audio']
        expected_text = request.form.get('expected_text', '')
        expected_jyutping = request.form.get('expected_jyutping', None)
        
        # 驗證
        if audio_file.filename == '':
            return jsonify({
                'success': False,
                'error': '沒有選擇文件'
            }), 400
        
        if not expected_text:
            return jsonify({
                'success': False,
                'error': '沒有提供預期文字'
            }), 400
        
        # 保存文件
        if audio_file and allowed_file(audio_file.filename):
            # 生成唯一文件名
            file_ext = audio_file.filename.rsplit('.', 1)[1].lower()
            filename = f"{uuid.uuid4()}.{file_ext}"
            filepath = os.path.join(app.config['UPLOAD_FOLDER'], filename)
            audio_file.save(filepath)
            
            # 評估
            evaluator = get_evaluator()
            result = evaluator.evaluate(
                audio_path=filepath,
                expected_text=expected_text,
                expected_jyutping=expected_jyutping
            )
            
            # 清理上傳的文件（可選）
            # os.remove(filepath)
            
            return jsonify({
                'success': True,
                'result': result
            })
        else:
            return jsonify({
                'success': False,
                'error': '不支持的文件格式'
            }), 400
            
    except Exception as e:
        print(f"評估錯誤: {e}")
        import traceback
        traceback.print_exc()
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500


@app.route('/api/model-status', methods=['GET'])
def model_status():
    """检查 ASR 模型状态"""
    evaluator = get_evaluator()
    return jsonify({
        'asr_enabled': config.ENABLE_ASR,
        'model_loaded': evaluator.asr_model is not None,
        'model_path': evaluator.model_path,
        'model_error': evaluator.model_load_error
    })


@app.route('/api/jyutping', methods=['POST'])
def text_to_jyutping():
    """
    將文字轉換為粵拼
    
    POST 參數:
        - text: 粵語文字
    
    返回:
        JSON 格式的粵拼
    """
    try:
        data = request.get_json()
        text = data.get('text', '')
        
        if not text:
            return jsonify({
                'success': False,
                'error': '沒有提供文字'
            }), 400
        
        evaluator = get_evaluator()
        jyutping = evaluator.text_to_jyutping(text)
        
        return jsonify({
            'success': True,
            'text': text,
            'jyutping': jyutping
        })
        
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500


@app.route('/api/words', methods=['GET'])
def get_practice_words():
    """
    獲取練習詞彙列表
    
    返回:
        常用粵語詞彙列表
    """
    import pandas as pd
    
    try:
        # 從數據集中讀取句子（帶粵拼）
        max_sentences = config.MAX_PRACTICE_SENTENCES
        chinese_df = pd.read_csv(
            os.path.join(config.DATA_DIR, 'validated_sentences.tsv'),
            sep='\t',
            nrows=max_sentences
        )
         
        jyutping_df = pd.read_csv(
            os.path.join(config.DATA_DIR, 'validated_sentences_jyutping.tsv'),
            sep='\t',
            nrows=max_sentences
        )
        
        # 讀取 validated.tsv 獲取音頻路徑
        validated_df = pd.read_csv(
            os.path.join(config.DATA_DIR, 'validated.tsv'),
            sep='\t'
        )
        
        # 合併中文和粵拼數據
        merged_df = pd.merge(
            chinese_df, 
            jyutping_df, 
            on='sentence_id', 
            suffixes=('_zh', '_jp')
        )
        
        # 再合併音頻路徑
        merged_df = pd.merge(
            merged_df,
            validated_df[['sentence_id', 'path']],
            on='sentence_id',
            how='left'
        )
        
        words = []
        for idx, row in merged_df.iterrows():
            # 注意：合併後列名是 sentence_zh 和 sentence_jp
            text = row.get('sentence_zh', '')
            jyutping = row.get('sentence_jp', '')
            domain = row.get('sentence_domain_zh', row.get('sentence_domain_jp', 'general'))
            audio_path = row.get('path', '')
            
            # 處理 NaN 值
            if pd.isna(text):
                text = ''
            if pd.isna(jyutping):
                jyutping = ''
            if pd.isna(domain) or domain == '':
                domain = 'general'
            if pd.isna(audio_path):
                audio_path = ''
            
            if text.strip() and jyutping.strip():
                word_data = {
                    'id': str(row['sentence_id']),
                    'text': str(text).strip(),
                    'jyutping': str(jyutping).strip(),
                    'domain': str(domain).strip() if domain else 'general'
                }
                
                # 只有當音頻文件存在時才添加 audio 欄位
                if audio_path and str(audio_path).strip():
                    audio_file = str(audio_path).strip()
                    # 檢查文件是否實際存在
                    audio_full_path = os.path.join(config.CLIPS_DIR, audio_file)
                    if os.path.exists(audio_full_path):
                        word_data['audio'] = f'/api/audio/{audio_file}'
                        print(f"找到音頻: {text} -> {audio_file}")
                    else:
                        print(f"音頻文件不存在: {audio_file}")
                else:
                    print(f"無音頻路徑: {text}")
                
                words.append(word_data)
        
        print(f"成功載入 {len(words)} 個練習詞彙")
        
        return jsonify({
            'success': True,
            'words': words[:max_sentences]  # 返回配置的數量
        })
        
    except Exception as e:
        print(f"讀取詞彙錯誤: {e}")
        import traceback
        traceback.print_exc()
        # 如果讀取失敗，返回預設詞彙
        default_words = [
            {'id': '1', 'text': '你好', 'jyutping': 'nei5 hou2', 'domain': 'general'},
            {'id': '2', 'text': '多謝', 'jyutping': 'do1 ze6', 'domain': 'general'},
            {'id': '3', 'text': '早晨', 'jyutping': 'zou2 san4', 'domain': 'general'},
            {'id': '4', 'text': '我叫小明', 'jyutping': 'ngo5 giu3 siu2 ming4', 'domain': 'general'},
            {'id': '5', 'text': '食飯未', 'jyutping': 'sik6 faan6 mei6', 'domain': 'general'},
            {'id': '6', 'text': '我覺得好悶好想離開', 'jyutping': 'ngo5 gok3 dak1 hou2 mun6 hou2 soeng2 lei4 hoi1', 'domain': 'general'},
            {'id': '7', 'text': '唯一嘅心願就係中六合彩', 'jyutping': 'wai4 jat1 ge3 sam1 jyun6 zau6 hai6 zung1 luk6 gap3 coi2', 'domain': 'general'},
            {'id': '8', 'text': '生人唔生膽', 'jyutping': 'saang1 jan4 m4 saang1 daam2', 'domain': 'general'},
            {'id': '9', 'text': '我緊張到胃痛', 'jyutping': 'ngo5 gan2 zoeng1 dou2 wai6 tung3', 'domain': 'healthcare'},
            {'id': '10', 'text': '老油條', 'jyutping': 'lou5 jau4 tiu2', 'domain': 'general'},
        ]
        
        return jsonify({
            'success': True,
            'words': default_words
        })


@app.route('/api/audio/<path:filename>', methods=['GET'])
def serve_audio(filename):
    """
    提供音頻文件
    
    Args:
        filename: 音頻文件名
    
    返回:
        音頻文件
    """
    try:
        audio_dir = config.CLIPS_DIR
        return send_from_directory(audio_dir, filename)
    except Exception as e:
        print(f"音頻文件錯誤: {e}")
        return jsonify({
            'success': False,
            'error': '找不到音頻文件'
        }), 404


if __name__ == '__main__':
    print(f"伺服器啟動中...")
    print(f"Market3D API listening on {config.FLASK_HOST}:{config.FLASK_PORT}")
    app.run(
        host=config.FLASK_HOST,
        port=config.FLASK_PORT,
        debug=config.FLASK_DEBUG
    )
