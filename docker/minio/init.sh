#!/bin/sh
set -eu

until mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1; do
  echo "等待 MinIO 就绪..."
  sleep 2
done

mc mb --ignore-existing "local/$OBJECT_STORAGE_BUCKET" >/dev/null
mc anonymous set none "local/$OBJECT_STORAGE_BUCKET" >/dev/null 2>&1 || true

policy_file=$(mktemp)
cat > "$policy_file" <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"],
      "Resource": ["arn:aws:s3:::$OBJECT_STORAGE_BUCKET/*"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": ["arn:aws:s3:::$OBJECT_STORAGE_BUCKET"]
    }
  ]
}
EOF

mc admin policy create local xszj-app "$policy_file" >/dev/null 2>&1 \
  || mc admin policy update local xszj-app "$policy_file" >/dev/null 2>&1 \
  || true
mc admin user add local "$OBJECT_STORAGE_ACCESS_KEY" "$OBJECT_STORAGE_SECRET_KEY" >/dev/null 2>&1 || true
mc admin policy attach local xszj-app --user "$OBJECT_STORAGE_ACCESS_KEY" >/dev/null 2>&1 || true

rm -f "$policy_file"
echo "MinIO 私有桶与服务账号已就绪：$OBJECT_STORAGE_BUCKET"
