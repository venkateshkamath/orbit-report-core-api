# The private signing key lives only in SSM. Never generate a private key in state.
variable "evidence_public_key_pem" {
  type        = string
  description = "CloudFront public key corresponding to the EVIDENCE_SIGNING_KEY SecureString."
  validation {
    condition     = startswith(trimspace(var.evidence_public_key_pem), "-----BEGIN PUBLIC KEY-----")
    error_message = "Supply only the public PEM."
  }
}

resource "aws_s3_bucket" "evidence" {
  bucket        = "prod-orbit-report-evidence-634972096320"
  force_destroy = false
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "evidence" {
  bucket                  = aws_s3_bucket.evidence.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "evidence" {
  bucket = aws_s3_bucket.evidence.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "evidence" {
  bucket = aws_s3_bucket.evidence.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_cloudfront_origin_access_control" "evidence" {
  name                              = "orbit-private-report-evidence"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_public_key" "evidence" {
  name_prefix = "orbit-evidence-"
  encoded_key = var.evidence_public_key_pem
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_cloudfront_key_group" "evidence" {
  name  = "orbit-private-report-evidence"
  items = [aws_cloudfront_public_key.evidence.id]
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

resource "aws_cloudfront_distribution" "evidence" {
  enabled         = true
  comment         = "Private report evidence. Signed server requests only."
  is_ipv6_enabled = true
  http_version    = "http2"
  origin {
    domain_name              = aws_s3_bucket.evidence.bucket_regional_domain_name
    origin_id                = "evidence"
    origin_access_control_id = aws_cloudfront_origin_access_control.evidence.id
  }
  default_cache_behavior {
    target_origin_id       = "evidence"
    viewer_protocol_policy = "https-only"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.disabled.id
    trusted_key_groups     = [aws_cloudfront_key_group.evidence.id]
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

resource "aws_s3_bucket_policy" "evidence" {
  bucket = aws_s3_bucket.evidence.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "TransportSecurity"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.evidence.arn, "${aws_s3_bucket.evidence.arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      },
      {
        Sid       = "PrivateDistributionOnly"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.evidence.arn}/screenshots/*"
        Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.evidence.arn } }
      },
      {
        Sid       = "DenyDirectReads"
        Effect    = "Deny"
        Principal = "*"
        Action    = ["s3:GetObject", "s3:GetObjectVersion"]
        Resource  = "${aws_s3_bucket.evidence.arn}/*"
        Condition = { ArnNotEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.evidence.arn } }
      },
      {
        Sid       = "RequireConditionalCreation"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.evidence.arn}/screenshots/*"
        Condition = { Null = { "s3:if-none-match" = "true" } }
      }
    ]
  })
  depends_on = [aws_s3_bucket_public_access_block.evidence]
}

output "evidence_bucket" {
  value = aws_s3_bucket.evidence.id
}
