CREATE TABLE IF NOT EXISTS `market3d_progress` (
  `user_id` int(11) NOT NULL,
  `total_xp` int unsigned NOT NULL DEFAULT 0,
  `week_xp` int unsigned NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_market3d_progress_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `market3d_completed_items` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `completion_key` varchar(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `stall_key` varchar(64) NOT NULL,
  `chinese_text` varchar(255) NOT NULL,
  `jyutping` varchar(255) NOT NULL,
  `meaning` varchar(512) NOT NULL DEFAULT '',
  `completed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_market3d_user_item` (`user_id`, `completion_key`),
  KEY `idx_market3d_completed_user` (`user_id`),
  CONSTRAINT `fk_market3d_completed_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
