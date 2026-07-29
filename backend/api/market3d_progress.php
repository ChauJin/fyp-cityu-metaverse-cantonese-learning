<?php
require_once 'config.php';

header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit();
}

function market3dRespond($payload, $status = 200) {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit();
}

function market3dClampInt($value, $minimum, $maximum) {
    $number = filter_var($value, FILTER_VALIDATE_INT);
    if ($number === false) {
        return $minimum;
    }
    return max($minimum, min($maximum, $number));
}

function market3dEnsureProgressRow($conn, $userId) {
    $stmt = $conn->prepare(
        'INSERT IGNORE INTO market3d_progress (user_id, total_xp, week_xp) VALUES (?, 0, 0)'
    );
    $stmt->bind_param('i', $userId);
    $stmt->execute();
    $stmt->close();
}

function market3dFetchProgress($conn, $userId) {
    $stmt = $conn->prepare(
        'SELECT u.username, p.user_id AS progress_user_id, '
        . 'COALESCE(p.total_xp, 0) AS total_xp, COALESCE(p.week_xp, 0) AS week_xp, '
        . 'p.updated_at '
        . 'FROM users u LEFT JOIN market3d_progress p ON p.user_id = u.id '
        . 'WHERE u.id = ? LIMIT 1'
    );
    $stmt->bind_param('i', $userId);
    $stmt->execute();
    $user = $stmt->get_result()->fetch_assoc();
    $stmt->close();

    if (!$user) {
        return null;
    }

    $completedItems = [];
    $stmt = $conn->prepare(
        'SELECT completion_key, stall_key, chinese_text, jyutping, meaning, completed_at '
        . 'FROM market3d_completed_items WHERE user_id = ? ORDER BY completed_at ASC'
    );
    $stmt->bind_param('i', $userId);
    $stmt->execute();
    $result = $stmt->get_result();
    while ($row = $result->fetch_assoc()) {
        $completedItems[$row['completion_key']] = [
            'stall_key' => $row['stall_key'],
            'text' => $row['chinese_text'],
            'jyutping' => $row['jyutping'],
            'meaning' => $row['meaning'],
            'completed_at' => $row['completed_at']
        ];
    }
    $stmt->close();

    return [
        'user_id' => (int)$userId,
        'username' => $user['username'],
        'has_server_progress' => $user['progress_user_id'] !== null,
        'total_xp' => (int)$user['total_xp'],
        'week_xp' => (int)$user['week_xp'],
        'words_learned' => count($completedItems),
        'completed_items' => $completedItems,
        'updated_at' => $user['updated_at']
    ];
}

function market3dReadRequest() {
    $data = json_decode(file_get_contents('php://input'), true);
    return is_array($data) ? $data : [];
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    market3dRespond(['success' => false, 'error' => 'POST requests only'], 405);
}

if (!isAuthenticated()) {
    market3dRespond([
        'success' => false,
        'error' => 'Authentication required',
        'session_expired' => true
    ], 401);
}

$data = market3dReadRequest();
$action = isset($data['action']) ? $data['action'] : '';
$userId = (int)$_SESSION['user_id'];

try {
    $conn->set_charset('utf8mb4');

    if ($action === 'get_progress') {
        $progress = market3dFetchProgress($conn, $userId);
        if (!$progress) {
            market3dRespond(['success' => false, 'error' => 'User not found'], 404);
        }
        market3dRespond(array_merge(['success' => true], $progress));
    }

    if ($action === 'migrate_local') {
        $totalXp = market3dClampInt(isset($data['total_xp']) ? $data['total_xp'] : 0, 0, 1000000);
        $weekXp = market3dClampInt(isset($data['week_xp']) ? $data['week_xp'] : 0, 0, $totalXp);
        $items = isset($data['completed_items']) && is_array($data['completed_items'])
            ? array_slice($data['completed_items'], 0, 500)
            : [];

        $conn->begin_transaction();
        $stmt = $conn->prepare(
            'SELECT p.user_id, p.total_xp, '
            . '(SELECT COUNT(*) FROM market3d_completed_items c WHERE c.user_id = p.user_id) AS completed_count '
            . 'FROM market3d_progress p WHERE p.user_id = ? FOR UPDATE'
        );
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $existingProgress = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        $canMigrate = !$existingProgress
            || ((int)$existingProgress['total_xp'] === 0 && (int)$existingProgress['completed_count'] === 0);

        if ($canMigrate) {
            if ($existingProgress) {
                $stmt = $conn->prepare(
                    'UPDATE market3d_progress SET total_xp = ?, week_xp = ? WHERE user_id = ?'
                );
                $stmt->bind_param('iii', $totalXp, $weekXp, $userId);
                $stmt->execute();
                $stmt->close();
            } else {
                $stmt = $conn->prepare(
                    'INSERT INTO market3d_progress (user_id, total_xp, week_xp) VALUES (?, ?, ?)'
                );
                $stmt->bind_param('iii', $userId, $totalXp, $weekXp);
                $stmt->execute();
                $stmt->close();
            }

            $stmt = $conn->prepare(
                'INSERT IGNORE INTO market3d_completed_items '
                . '(user_id, completion_key, stall_key, chinese_text, jyutping, meaning, completed_at) '
                . 'VALUES (?, ?, ?, ?, ?, ?, FROM_UNIXTIME(? / 1000))'
            );
            foreach ($items as $item) {
                $completionKey = substr(trim(isset($item['completion_key']) ? $item['completion_key'] : ''), 0, 180);
                if ($completionKey === '') {
                    continue;
                }
                $stallKey = substr(trim(isset($item['stall_key']) ? $item['stall_key'] : ''), 0, 64);
                $text = substr(trim(isset($item['text']) ? $item['text'] : ''), 0, 255);
                $jyutping = substr(trim(isset($item['jyutping']) ? $item['jyutping'] : ''), 0, 255);
                $meaning = substr(trim(isset($item['meaning']) ? $item['meaning'] : ''), 0, 512);
                $completedAt = market3dClampInt(
                    isset($item['completed_at']) ? $item['completed_at'] : (int)(microtime(true) * 1000),
                    1,
                    2147483647000
                );
                $stmt->bind_param(
                    'isssssi',
                    $userId,
                    $completionKey,
                    $stallKey,
                    $text,
                    $jyutping,
                    $meaning,
                    $completedAt
                );
                $stmt->execute();
            }
            $stmt->close();
        }

        $conn->commit();
        $progress = market3dFetchProgress($conn, $userId);
        market3dRespond(array_merge([
            'success' => true,
            'migrated' => $canMigrate
        ], $progress));
    }

    if ($action === 'complete_item') {
        $completionKey = substr(trim(isset($data['completion_key']) ? $data['completion_key'] : ''), 0, 180);
        $stallKey = substr(trim(isset($data['stall_key']) ? $data['stall_key'] : ''), 0, 64);
        $text = substr(trim(isset($data['text']) ? $data['text'] : ''), 0, 255);
        $jyutping = substr(trim(isset($data['jyutping']) ? $data['jyutping'] : ''), 0, 255);
        $meaning = substr(trim(isset($data['meaning']) ? $data['meaning'] : ''), 0, 512);

        if ($completionKey === '' || $stallKey === '' || $text === '' || $jyutping === '') {
            market3dRespond(['success' => false, 'error' => 'Incomplete vocabulary item'], 400);
        }

        $conn->begin_transaction();
        market3dEnsureProgressRow($conn, $userId);

        $stmt = $conn->prepare(
            'INSERT IGNORE INTO market3d_completed_items '
            . '(user_id, completion_key, stall_key, chinese_text, jyutping, meaning) '
            . 'VALUES (?, ?, ?, ?, ?, ?)'
        );
        $stmt->bind_param('isssss', $userId, $completionKey, $stallKey, $text, $jyutping, $meaning);
        $stmt->execute();
        $isNewCompletion = $stmt->affected_rows === 1;
        $stmt->close();

        $awardedXp = 0;
        if ($isNewCompletion) {
            $awardedXp = 20;
            $stmt = $conn->prepare(
                'UPDATE market3d_progress '
                . 'SET total_xp = total_xp + ?, week_xp = week_xp + ? WHERE user_id = ?'
            );
            $stmt->bind_param('iii', $awardedXp, $awardedXp, $userId);
            $stmt->execute();
            $stmt->close();
        }

        $conn->commit();
        $progress = market3dFetchProgress($conn, $userId);
        market3dRespond(array_merge([
            'success' => true,
            'already_completed' => !$isNewCompletion,
            'awarded_xp' => $awardedXp
        ], $progress));
    }

    if ($action === 'add_xp') {
        $xp = market3dClampInt(isset($data['xp']) ? $data['xp'] : 0, 0, 500);
        $reason = isset($data['reason']) ? $data['reason'] : '';
        if ($xp <= 0 || $reason !== 'millionaire_quiz') {
            market3dRespond(['success' => false, 'error' => 'Invalid XP award'], 400);
        }

        market3dEnsureProgressRow($conn, $userId);
        $stmt = $conn->prepare(
            'UPDATE market3d_progress '
            . 'SET total_xp = total_xp + ?, week_xp = week_xp + ? WHERE user_id = ?'
        );
        $stmt->bind_param('iii', $xp, $xp, $userId);
        $stmt->execute();
        $stmt->close();

        $progress = market3dFetchProgress($conn, $userId);
        market3dRespond(array_merge([
            'success' => true,
            'awarded_xp' => $xp
        ], $progress));
    }

    if ($action === 'leaderboard') {
        $stmt = $conn->prepare(
            'SELECT u.id AS user_id, u.username, p.total_xp, p.week_xp '
            . 'FROM market3d_progress p INNER JOIN users u ON u.id = p.user_id '
            . 'ORDER BY p.total_xp DESC, u.username ASC LIMIT 100'
        );
        $stmt->execute();
        $result = $stmt->get_result();
        $leaderboard = [];
        while ($row = $result->fetch_assoc()) {
            $leaderboard[] = [
                'user_id' => (int)$row['user_id'],
                'username' => $row['username'],
                'total_xp' => (int)$row['total_xp'],
                'week_xp' => (int)$row['week_xp']
            ];
        }
        $stmt->close();
        market3dRespond(['success' => true, 'leaderboard' => $leaderboard]);
    }

    market3dRespond(['success' => false, 'error' => 'Unknown action'], 400);
} catch (Throwable $error) {
    if ($conn->errno) {
        try {
            $conn->rollback();
        } catch (Throwable $ignored) {
        }
    }
    error_log('Market3D progress API error: ' . $error->getMessage());
    market3dRespond([
        'success' => false,
        'error' => 'Market3D progress storage is unavailable'
    ], 500);
}
