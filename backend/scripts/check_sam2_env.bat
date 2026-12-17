@echo off
REM ============================================================
REM  P0 本地验证脚本：SAM2 环境检查 + CPU 抽帧/传播 curl 链路
REM  位置：backend/scripts/check_sam2_env.bat
REM  用途：验证 1.2 底座在「本地 CPU」上是否真能跑通 SAM2 链路
REM        （不依赖任何双路线代码，下午第一件事先跑这个）
REM  前置：后端已用 .venv312 启动在 http://localhost:8000
REM ============================================================
setlocal EnableDelayedExpansion

REM ---- 路径解析：scripts/ -> backend/ -> 项目根 ----
set "SCRIPT_DIR=%~dp0"
REM 规范化：ROOT_DIR = 项目根（scripts 的上两级），BACKEND_DIR = 项目根/backend
for %%I in ("%SCRIPT_DIR%..\..") do set "ROOT_DIR=%%~fI"
for %%I in ("%ROOT_DIR%\backend") do set "BACKEND_DIR=%%~fI"
set "PY=%ROOT_DIR%\.venv312\Scripts\python.exe"

echo ============================================================
echo   P0 本地验证：SAM2 环境 + CPU 抽帧/传播链路
echo ============================================================
echo.

REM ============================================================
REM  步骤 1：检查 sam2 包是否可 import（装不上则传播静默回退 rembg）
REM ============================================================
echo [1/4] 检查 segment-anything-2 是否已安装...
if not exist "%PY%" (
    echo   [错误] 未找到虚拟环境 %PY%
    echo   请先创建 .venv312 并安装依赖（含 sam2 / torch / opencv-python）
    goto :fail
)
"%PY%" -c "import sam2; print('  [OK] sam2 包位置:', sam2.__file__)" 2>nul
if errorlevel 1 (
    echo   [失败] 未安装 segment-anything-2 —— 传播会回退 rembg，验证失真！
    echo   修复：%ROOT_DIR%\.venv312\Scripts\pip.exe install segment-anything-2
    goto :fail
) else (
    echo   [OK] sam2 包可正常 import
)

REM ============================================================
REM  步骤 2：检查权重 sam2.1_hiera_large.pt 是否存在（3 个候选路径）
REM ============================================================
echo.
echo [2/4] 检查 SAM2 权重 sam2.1_hiera_large.pt ...
set "CKPT_FOUND="
set "CAND1=%BACKEND_DIR%\models\segment-anything-2\sam2.1_hiera_large.pt"
set "CAND2=%USERPROFILE%\.cache\segment-anything-2\sam2.1_hiera_large.pt"
set "CAND3=%ROOT_DIR%\models\segment-anything-2\sam2.1_hiera_large.pt"
if exist "%CAND1%" set "CKPT_FOUND=%CAND1%"
if exist "%CAND2%" set "CKPT_FOUND=%CAND2%"
if exist "%CAND3%" set "CKPT_FOUND=%CAND3%"
if defined CKPT_FOUND (
    echo   [OK] 权重已找到: %CKPT_FOUND%
) else (
    echo   [失败] 三个候选路径均未找到 sam2.1_hiera_large.pt：
    echo     - %CAND1%
    echo     - %CAND2%
    echo     - %CAND3%
    echo   修复：下载权重放到上述任一路径（默认 backend/models/segment-anything-2/）
    goto :fail
)

REM ============================================================
REM  步骤 3：检查 torch CUDA 状态（确认会自动降级 CPU 而非误报错）
REM ============================================================
echo.
echo [3/4] 检查 torch 设备自动降级（CPU 本地应当 cuda=False）...
"%PY%" -c "import torch; print('  [INFO] cuda.is_available =', torch.cuda.is_available())" 2>nul
if errorlevel 1 (
    echo   [警告] torch 导入失败，请检查依赖
    goto :fail
)

REM ============================================================
REM  步骤 4：curl 跑通抽帧 + 传播链路
REM ============================================================
echo.
echo [4/4] 检查后端存活 + 跑 curl 链路...
set "BASE=http://localhost:8000/api/v1/media"

REM 4.1 后端存活
curl -s -m 5 "%BASE%/tasks/nonexistent" >nul 2>&1
if errorlevel 1 (
    echo   [提示] 后端未响应，请先启动后端：
    echo     cd %BACKEND_DIR% ^&^& %ROOT_DIR%\.venv312\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
    goto :fail
)
echo   [OK] 后端 http://localhost:8000 已存活

REM 4.2 选一个样例视频（可调：设置 VIDEO 变量覆盖）
if not defined VIDEO set "VIDEO=%BACKEND_DIR%\uploads\media\frames\1786107004364-19440\input.mp4"
if not exist "%VIDEO%" (
    echo   [警告] 样例视频不存在: %VIDEO%
    echo   请设置 VIDEO 变量指向你的测试视频，例如：
    echo     set VIDEO=D:\path\to\test.mp4 ^&^& %~f0
    goto :fail
)
echo   [INFO] 使用测试视频: %VIDEO%

REM 4.3 抽帧（angle 模式，不自动抠图，max_frames=12）
echo.
echo   -- 抽帧 POST /extract-frames (mode=angle, auto_matting=false) --
curl -s -m 60 -F "files=@%VIDEO%" -F "mode=angle" -F "auto_matting=false" -F "max_frames=12" -F "naming=angle" "%BASE%/extract-frames" > "%TEMP%\p0_extract.json"
type "%TEMP%\p0_extract.json"
echo.
REM 提取 task_id（写文件避免 cmd 管道转义问题）
for /f "tokens=*" %%a in ('%PY% -c "import json;print(json.load(open(r'%TEMP%\p0_extract.json')).get('task_id',''))"') do set "TASK_ID=%%a"
if not defined TASK_ID (
    echo   [失败] 抽帧未返回 task_id，检查后端日志
    goto :fail
)
echo   [OK] 抽帧任务已提交 task_id=%TASK_ID%

REM 4.4 轮询任务状态（最多 30 次，每次 2s）
echo.
echo   -- 轮询 GET /tasks/%TASK_ID% --
set "ANGLE_NAME="
for /L %%n in (1,1,30) do (
    curl -s -m 5 "%BASE%/tasks/%TASK_ID%" > "%TEMP%\p0_task.json"
    echo   [轮询 %%n] 
    type "%TEMP%\p0_task.json" | findstr /i "status" 
    REM 检测完成 + 提取第一帧 name
    for /f "tokens=*" %%a in ('%PY% -c "import json;d=json.load(open(r'%TEMP%\p0_task.json'));fr=d.get('frames') or [];print(fr[0].get('name','') if fr else '')"') do set "ANGLE_NAME=%%a"
    findstr /i "done completed" "%TEMP%\p0_task.json" >nul && goto :extract_done
    ping -n 2 127.0.0.1 >nul
)
:extract_done
if defined ANGLE_NAME (
    echo   [OK] 抽帧完成，首帧 name=%ANGLE_NAME% （应为 _000_xxxdeg 格式）
) else (
    echo   [警告] 未解析到 angle name，可能未用 naming=angle，请检查响应
)

REM 4.5 传播（首帧 box prompt，模型 sam2_hq）
echo.
echo   -- 传播 POST /matting/propagate (model=sam2_hq, prompt_type=box) --
REM first_prompt 必须是 JSON {"type":"box","data":[x,y,w,h]}
curl -s -m 120 -F "task_id=%TASK_ID%" -F "model=sam2_hq" -F "first_prompt={\"type\":\"box\",\"data\":[50,50,200,200]}" -F "prompt_type=box" "%BASE%/matting/propagate" > "%TEMP%\p0_prop.json"
type "%TEMP%\p0_prop.json"
echo.
REM 判定：从 frames[] 聚合 track_ok 数量 + 首帧 mask_input_b64 长度
for /f "tokens=*" %%a in ('%PY% -c "import json;d=json.load(open(r'%TEMP%\p0_prop.json'));fr=d.get('frames') or [];ok=sum(1 for f in fr if f.get('track_ok'));mi=len((fr[0].get('mask_input_b64') or '') if fr else '');mt=sum(1 for f in fr if f.get('matted_url'));print('frames=',len(fr),' track_ok=',ok,' mask_input_len=',mi,' matted=',mt)"') do set "PROP_JUDGE=%%a"
echo.
echo   [判定] %PROP_JUDGE%

echo.
echo ============================================================
if defined PROP_JUDGE (
    echo   P0 验证结果：
    echo     判定指标: %PROP_JUDGE%
    echo     真 SAM2 链路跑通标志: track_ok 为正 且 matted 为正 (matted_url 非空)
    echo     注意: mask_input_b64 当前接口恒为 null (非 rembg 回退标志)
    echo     若 track_ok=0 或 matted=0 说明传播失败/回退, 查步骤 1/2
) else (
    echo   传播请求未返回有效 JSON，请查看后端日志
)
echo ============================================================
goto :eof

:fail
echo.
echo [P0 验证中止] 上述前置条件未满足，请先修复后再跑。
exit /b 1
