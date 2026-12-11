resource "aws_lambda_function" "nightly_plan" {
  function_name = "northwind-nightly-plan"
  runtime       = "nodejs20.x"
  handler       = "index.handler"
}

resource "aws_db_instance" "main" {
  engine         = "postgres"
  engine_version = "14.12"
  instance_class = "db.t3.medium"
}
