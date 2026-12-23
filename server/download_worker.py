import hashlib
import sys
import os
import json
import time
import argparse
import re
import urllib.error
import urllib.request
import urllib.parse
import ssl

def format_speed(bytes_per_sec):
    if bytes_per_sec < 1024:
        return f"{bytes_per_sec:.1f} B/s"
    elif bytes_per_sec < 1024 * 1024:
        return f"{bytes_per_sec/1024:.1f} KB/s"
    else:
        return f"{bytes_per_sec/(1024*1024):.2f} MB/s"

def format_bytes(b):
    if b < 1024:
        return f"{b} B"
    elif b < 1024 * 1024:
        return f"{b/1024:.1f} KB"
    elif b < 1024 * 1024 * 1024:
        return f"{b/(1024*1024):.1f} MB"
    else:
        return f"{b/(1024*1024*1024):.2f} GB"

def emit_json(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False) + "\n")
    sys.stdout.flush()

def download_via_huggingface_hub(repo_id, filename, local_dir, endpoint, token, temp_path):
    try:
        from huggingface_hub import hf_hub_download
        emit_json({"type": "info", "message": f"使用 huggingface_hub 从镜像 {endpoint} 下载..."})
        
        # 确保目录存在
        os.makedirs(local_dir, exist_ok=True)
        
        start_t = time.time()
        file_path = hf_hub_download(
            repo_id=repo_id,
            filename=filename,
            local_dir=local_dir,
            endpoint=endpoint,
            token=token if token else False
        )
        remove_partial_files(temp_path, temp_path + '.json')
        duration = time.time() - start_t
        file_size = os.path.getsize(file_path)
        emit_json({"type": "completed", "file_path": file_path, "file_size_formatted": format_bytes(file_size),
                   "duration": round(duration, 2)})
        return True
    except Exception as e:
        emit_json({"type": "error", "message": f"huggingface_hub 下载失败: {str(e)}"})
        return False

class DownloadRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        redirect = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirect and urllib.parse.urlsplit(req.full_url)[:2] != urllib.parse.urlsplit(newurl)[:2]:
            redirect.remove_header("Authorization")
        return redirect


def remove_partial_files(*paths):
    for file_path in paths:
        try:
            os.unlink(file_path)
        except FileNotFoundError:
            pass
        except OSError as err:
            emit_json({"type": "stream_error", "message": f"清理下载断点失败: {err}"})


def strong_etag(value):
    return isinstance(value, str) and re.fullmatch(r'"[!#-~\x80-\xff]*"', value) is not None


def resource_id(response):
    # 重定向可能指向不同的资源；仅保存摘要，避免落盘签名 URL。
    return hashlib.sha256(response.geturl().encode("utf-8")).hexdigest()


def download_stream(repo_id, filename, local_dir, endpoint, token=None):
    root = os.path.realpath(local_dir)
    parts = filename.split("/")
    if (not filename.lower().endswith(".gguf") or re.search(r'[\\:<>"|?*\x00-\x1f]', filename)
            or any(part in ("", ".", "..") or part.endswith((".", " ")) for part in parts)
            or any(re.match(r"^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)", part, re.I)
                   for part in parts)
            or not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo_id)
            or any(part in (".", "..") for part in repo_id.split("/"))):
        raise ValueError("无效的 GGUF 下载路径或仓库")

    target_path = os.path.join(root, *parts)
    temp_path = target_path + ".downloading"
    metadata_path = temp_path + ".json"
    for file_path in (target_path, temp_path, metadata_path):
        if (os.path.normcase(os.path.realpath(file_path)) != os.path.normcase(file_path)
                or (os.path.lexists(file_path) and (not os.path.isfile(file_path) or os.stat(file_path).st_nlink > 1))):
            raise ValueError("下载路径必须位于模型目录内，且目标必须是普通文件")

    endpoint = endpoint.rstrip("/")
    endpoint_url = urllib.parse.urlsplit(endpoint)
    if (endpoint_url.scheme not in ("http", "https") or not endpoint_url.hostname or endpoint_url.username
            or endpoint_url.password or endpoint_url.query or endpoint_url.fragment):
        raise ValueError("无效的下载镜像地址")
    if token and endpoint_url.scheme != "https":
        raise ValueError("使用 HF Token 时，镜像地址必须采用 HTTPS")

    os.makedirs(os.path.dirname(target_path), exist_ok=True)
    url = f"{endpoint}/{repo_id}/resolve/main/{urllib.parse.quote(filename)}"
    headers = {"User-Agent": "LlamaManage-Downloader/1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    opener = urllib.request.build_opener(
        urllib.request.HTTPSHandler(context=ssl.create_default_context()), DownloadRedirectHandler()
    )
    downloaded_bytes = os.path.getsize(temp_path) if os.path.exists(temp_path) else 0
    previous = {}
    if downloaded_bytes:
        try:
            with open(metadata_path, encoding="utf-8") as metadata:
                previous = json.load(metadata)
        except (OSError, ValueError):
            pass
        if (isinstance(previous, dict) and previous.get("url") == url
                and strong_etag(previous.get("etag")) and previous.get("resource")):
            headers["Range"] = f"bytes={downloaded_bytes}-"
            headers["If-Range"] = previous["etag"]

    start_time = time.time()
    try:
        try:
            response = opener.open(urllib.request.Request(url, headers=headers), timeout=30)
        except urllib.error.HTTPError as err:
            err.close()
            if err.code != 416 or "Range" not in headers:
                raise
            # 收到镜像的完整响应后再覆盖已有断点。
            headers.pop("Range")
            headers.pop("If-Range")
            downloaded_bytes = 0
            response = opener.open(urllib.request.Request(url, headers=headers), timeout=30)

        if response.getcode() == 206 and "Range" in headers and (
                response.headers.get("ETag") != previous["etag"] or resource_id(response) != previous["resource"]):
            response.close()
            headers.pop("Range")
            headers.pop("If-Range")
            response = opener.open(urllib.request.Request(url, headers=headers), timeout=30)

        with response:
            status = response.getcode()
            content_length = response.headers.get("Content-Length")
            if status == 206:
                match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("Content-Range", ""))
                if ("Range" not in headers or not match or int(match[1]) != downloaded_bytes
                        or int(match[2]) != int(match[3]) - 1):
                    raise ValueError("镜像返回了不匹配的下载范围")
                total_bytes = int(match[3])
            elif status == 200:
                downloaded_bytes = 0
                total_bytes = int(content_length) if content_length is not None else None
            else:
                raise ValueError(f"镜像返回了意外状态码: {status}")

            total_formatted = format_bytes(total_bytes) if total_bytes is not None else "未知"
            emit_json({
                "type": "start",
                "total_bytes": total_bytes,
                "total_formatted": total_formatted,
                "downloaded": downloaded_bytes,
                "downloaded_formatted": format_bytes(downloaded_bytes),
                "resume": status == 206
            })

            with open(temp_path, "ab" if downloaded_bytes else "wb") as output:
                if status == 200:
                    # 此时临时文件已截断。即使写元数据时中断，旧字节也不会被标为新版本。
                    with open(metadata_path, "w", encoding="utf-8") as metadata:
                        json.dump({"url": url, "etag": response.headers.get("ETag"),
                                   "resource": resource_id(response)}, metadata)
                last_time = time.time()
                last_bytes = downloaded_bytes
                while chunk := response.read(1024 * 1024):
                    output.write(chunk)
                    downloaded_bytes += len(chunk)
                    now = time.time()
                    if now - last_time >= 0.5:
                        speed = (downloaded_bytes - last_bytes) / (now - last_time)
                        emit_json({
                            "type": "progress",
                            "downloaded": downloaded_bytes,
                            "downloaded_formatted": format_bytes(downloaded_bytes),
                            "total": total_bytes,
                            "total_formatted": total_formatted,
                            "percent": round(downloaded_bytes / total_bytes * 100, 2) if total_bytes else 0,
                            "speed": format_speed(speed),
                            "eta_seconds": int((total_bytes - downloaded_bytes) / speed) if total_bytes and speed > 0 else 0
                        })
                        last_time = now
                        last_bytes = downloaded_bytes

        if not downloaded_bytes or (total_bytes is not None and downloaded_bytes != total_bytes):
            raise IOError("下载文件为空或大小与镜像响应不一致")
        os.replace(temp_path, target_path)
        remove_partial_files(metadata_path)
        emit_json({
            "type": "completed",
            "file_path": target_path,
            "file_size": downloaded_bytes,
            "file_size_formatted": format_bytes(downloaded_bytes),
            "duration": round(time.time() - start_time, 2)
        })
        return True
    except Exception as err:
        emit_json({"type": "stream_error", "message": f"直接下载中断: {err}，正在尝试 huggingface_hub"})
        return download_via_huggingface_hub(repo_id, filename, root, endpoint, token, temp_path)


def main():
    # The portable interpreter runs in isolated mode and ignores PYTHONIOENCODING.
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="HuggingFace GGUF Downloader")
    parser.add_argument("--repo_id", required=True, help="Hugging Face Repository ID (e.g., empero-ai/Qwen3.8-9B-GGUF)")
    parser.add_argument("--filename", required=True, help="GGUF Filename (e.g., Qwen3.8-9B-Q4_K_M.gguf)")
    parser.add_argument("--local_dir", required=True, help="Local directory to save the file")
    parser.add_argument("--endpoint", default="https://hf-mirror.com", help="Hugging Face endpoint/mirror")
    parser.add_argument("--token", default=None, help="Hugging Face Token (optional)")

    args = parser.parse_args()

    emit_json({
        "type": "init",
        "repo_id": args.repo_id,
        "filename": args.filename,
        "local_dir": args.local_dir,
        "endpoint": args.endpoint
    })

    env_token = os.environ.pop("LLAMA_DOWNLOAD_TOKEN", None)
    token = args.token if args.token is not None else env_token
    try:
        success = download_stream(args.repo_id, args.filename, args.local_dir, args.endpoint, token)
    except (OSError, ValueError) as err:
        emit_json({"type": "error", "message": str(err)})
        success = False
    if not success:
        sys.exit(1)

if __name__ == "__main__":
    main()
