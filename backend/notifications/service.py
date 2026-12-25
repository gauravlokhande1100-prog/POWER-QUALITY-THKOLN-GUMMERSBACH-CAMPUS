# TODO: send email and push notifications when alarms trigger
# Libraries: smtplib (email), web-push (PWA push)


def send_email(to: str, subject: str, body: str):
    raise NotImplementedError


def send_push(subscription: dict, message: str):
    raise NotImplementedError
