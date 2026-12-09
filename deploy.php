<?php
/**
 * Codecastic GH - Automated GitHub Webhook Deployment
 * 
 * GitHub Webhook URL: https://codecasticgh.com/deploy.php
 * Secret: codecastic_deploy_2026
 */

$secret = 'codecastic_deploy_2026';
$repo_dir = '/home/codecast/repositories/codecastic-gh';
$deploy_dir = '/home/codecast/public_html';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Content-Type: application/json');
    echo json_encode([
        'status' => 'ready',
        'message' => 'Codecastic GitHub Webhook Endpoint is active. Send POST with GitHub webhook payload to trigger deployment.'
    ]);
    exit;
}

$payload = file_get_contents('php://input');
$signature = $_SERVER['HTTP_X_HUB_SIGNATURE_256'] ?? '';

if ($signature && $secret) {
    $expected = 'sha256=' . hash_hmac('sha256', $payload, $secret);
    if (!hash_equals($expected, $signature)) {
        http_response_code(403);
        header('Content-Type: application/json');
        echo json_encode(['error' => 'Invalid Webhook Signature.']);
        exit;
    }
}

$output = [];
$return_code = 0;

// 0. Always snapshot live database before deploying
if (file_exists("{$deploy_dir}/data/db.json")) {
    @mkdir("{$deploy_dir}/data/backups", 0777, true);
    @copy("{$deploy_dir}/data/db.json", "{$deploy_dir}/data/backups/pre-deploy-" . date('Y-m-d_H-i-s') . ".json");
}

// 1. Pull latest commits from GitHub
exec("cd {$repo_dir} && git checkout main 2>&1 && git pull origin main 2>&1", $output, $return_code);

// 2. Deploy compiled files to public web directory
if (file_exists("{$repo_dir}/website/dist")) {
    // Copy into public_html root so LiteSpeed directly serves index.html and assets
    exec("cp -r {$repo_dir}/website/dist/* {$deploy_dir}/ 2>&1", $output);
    // Also copy into public_html/dist/ so Node.js (app.js) can serve from ./dist
    @mkdir("{$deploy_dir}/dist", 0755, true);
    exec("cp -r {$repo_dir}/website/dist/* {$deploy_dir}/dist/ 2>&1", $output);
}
if (file_exists("{$repo_dir}/website/.htaccess")) {
    exec("cp {$repo_dir}/website/.htaccess {$deploy_dir}/.htaccess 2>&1", $output);
}
if (file_exists("{$repo_dir}/website/app.js")) {
    exec("cp {$repo_dir}/website/app.js {$deploy_dir}/app.js 2>&1", $output);
}
if (file_exists("{$repo_dir}/website/api.php")) {
    exec("cp {$repo_dir}/website/api.php {$deploy_dir}/api.php 2>&1", $output);
}
if (file_exists("{$repo_dir}/website/package.json")) {
    exec("cp {$repo_dir}/website/package.json {$deploy_dir}/package.json 2>&1", $output);
}
if (file_exists("{$repo_dir}/website/data/seed.json")) {
    @mkdir("{$deploy_dir}/data", 0755, true);
    exec("cp {$repo_dir}/website/data/seed.json {$deploy_dir}/data/seed.json 2>&1", $output);
}

// 3. Restart Node.js application via Phusion Passenger restart hook
@mkdir("{$deploy_dir}/tmp", 0755, true);
exec("touch {$deploy_dir}/tmp/restart.txt 2>&1");

http_response_code(200);
header('Content-Type: application/json');
echo json_encode([
    'ok' => true,
    'message' => 'Deployment executed successfully.',
    'output' => $output
]);
